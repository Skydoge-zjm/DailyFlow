// 项目模式：按项目推进结果，任务以树的形式挂在线路图上
import type { Data, Task } from "./types.ts";
import { el, matchesFilter, type OpenFilter, type RenderOpts } from "./ui-shared.ts";
import { icon } from "./icons.ts";
import { taskItem } from "./ui-task-card.ts";
import { summarySection, type StageView } from "./ui-lane.ts";

type ProjectView = "board" | "tree";
let projectView: ProjectView = "board";

function taskOrder(left: Task, right: Task): number {
  return (left.date || "9999").localeCompare(right.date || "9999")
    || (left.start || "99:99").localeCompare(right.start || "99:99")
    || left.title.localeCompare(right.title)
    || left.id.localeCompare(right.id);
}

function taskChildren(tasks: Task[]): Map<string, Task[]> {
  const children = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.parent_id) continue;
    const siblings = children.get(task.parent_id) || [];
    siblings.push(task);
    children.set(task.parent_id, siblings);
  }
  for (const siblings of children.values()) siblings.sort(taskOrder);
  return children;
}

/** 搜索命中某个任务时，把它的上级一并显示出来，保证树不断链 */
function matchingTreeTaskIds(tasks: Task[], query: string): Set<string> {
  if (!query) return new Set(tasks.map((task) => task.id));
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visible = new Set<string>();
  for (const task of tasks) {
    const fields = [task.title, task.notes, task.date, ...task.tags];
    if (!fields.some((value) => value.toLocaleLowerCase().includes(query))) continue;
    let current: Task | undefined = task;
    const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      visible.add(current.id);
      seen.add(current.id);
      current = current.parent_id ? byId.get(current.parent_id) : undefined;
    }
  }
  return visible;
}

function projectTrack(done: number, total: number): HTMLElement {
  const label = `完成 ${done} / ${total}`;
  if (total <= 30) {
    return el(
      "div",
      { class: "project-track", role: "img", "aria-label": label },
      ...Array.from({ length: total }, (_, index) => el("i", { class: index < done ? "on" : "" })),
    );
  }
  const percentage = total ? Math.round((done / total) * 100) : 0;
  return el(
    "div",
    { class: "project-track is-dense", role: "img", "aria-label": label },
    el("i", { class: "on", style: `width:${percentage}%` }),
  );
}

function emptyState(title: string, hint: string): HTMLElement {
  return el("div", { class: "empty" }, el("div", { class: "empty-title" }, title), el("div", { class: "empty-hint" }, hint));
}

export function renderProjectsBoard(
  data: Data,
  opts: RenderOpts,
  search: string,
  filter: OpenFilter,
  showArchived: boolean,
  onToggleArchived: () => void,
): StageView {
  const board = el("div", { class: "projects", "data-scroll": "projects" });
  const query = search.trim().toLocaleLowerCase();
  const treeView = projectView === "tree";
  let visibleCount = 0;

  // —— 工具条：视图切换 / 新建项目 / 显示归档 ——
  const setView = (view: ProjectView) => {
    if (projectView === view) return;
    projectView = view;
    window.__dailyflow.rerender();
  };
  const projectName = el("input", { type: "text", placeholder: "项目名称", "aria-label": "项目名称", maxlength: "80" });
  const projectDescription = el("input", { type: "text", placeholder: "目标或说明（可选）", "aria-label": "项目说明", maxlength: "200" });
  const createForm = el(
    "form",
    { class: "project-form", hidden: "" },
    projectName,
    projectDescription,
    el("button", { type: "submit", class: "btn btn-sm btn-primary" }, "创建"),
    el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "取消"),
  );
  const closeCreateForm = () => {
    createForm.hidden = true;
    projectName.value = "";
    projectDescription.value = "";
  };
  createForm.querySelector<HTMLButtonElement>(".btn-ghost")!.addEventListener("click", closeCreateForm);
  createForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = projectName.value.trim();
    if (!name) {
      projectName.focus();
      return;
    }
    const args = ["project", "add", name];
    if (projectDescription.value.trim()) args.push("--description", projectDescription.value.trim());
    const result = await opts.onCall(args);
    if (result.ok) closeCreateForm();
  });
  const createButton = el(
    "button",
    {
      class: "btn btn-sm btn-primary",
      type: "button",
      onclick: () => {
        createForm.hidden = !createForm.hidden;
        if (!createForm.hidden) projectName.focus();
      },
    },
    icon("plus", 14),
    "新建项目",
  );

  board.append(
    el(
      "div",
      { class: "projects-bar" },
      el(
        "div",
        { class: "seg", role: "group", "aria-label": "项目视图" },
        el("button", { class: treeView ? "" : "is-active", type: "button", "aria-pressed": String(!treeView), onclick: () => setView("board") }, "项目板"),
        el("button", { class: treeView ? "is-active" : "", type: "button", "aria-pressed": String(treeView), onclick: () => setView("tree") }, "树状视图"),
      ),
      createButton,
      el("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: onToggleArchived }, showArchived ? "隐藏归档" : "显示归档"),
    ),
    createForm,
  );

  const projects = data.projects
    .filter((project) => showArchived || !project.archived)
    .slice()
    .sort((left, right) => Number(left.archived) - Number(right.archived) || left.name.localeCompare(right.name));
  const tasksByProject = new Map<string, Task[]>();
  for (const task of data.tasks) {
    if (!task.project_id) continue;
    const tasks = tasksByProject.get(task.project_id) || [];
    tasks.push(task);
    tasksByProject.set(task.project_id, tasks);
  }

  const renderTree = (tasks: Task[], projectMatches: boolean, emptyText: string): HTMLElement => {
    const visibleIds = projectMatches ? new Set(tasks.map((task) => task.id)) : matchingTreeTaskIds(tasks, query);
    const visible = tasks.filter((task) => visibleIds.has(task.id));
    const roots = visible.filter((task) => !task.parent_id || !visibleIds.has(task.parent_id)).sort(taskOrder);
    const children = taskChildren(visible);
    visibleCount += visible.length;
    const tree = el("div", { class: "project-tree" });
    if (roots.length) {
      for (const task of roots) tree.append(taskItem(task, opts, { variant: "row", showDate: true, tree: children }));
    } else {
      tree.append(el("div", { class: "project-empty" }, visible.length ? "任务关系有循环，无法显示这棵树。" : emptyText));
    }
    return tree;
  };

  for (const project of projects) {
    const projectTasks = (tasksByProject.get(project.id) || []).filter((task) => matchesFilter(task.done, filter));
    const projectMatches = query.length > 0 && [project.name, project.description].some((value) => value.toLocaleLowerCase().includes(query));
    if (query && !projectMatches && !matchingTreeTaskIds(projectTasks, query).size) continue;
    const all = tasksByProject.get(project.id) || [];
    const open = all.filter((task) => !task.done).length;
    const done = all.length - open;
    const tree = renderTree(projectTasks, projectMatches, query ? "没有匹配的任务。" : "这个项目还没有任务。");

    const head = el(
      "div",
      { class: "project-head" },
      el("h3", { class: "project-name" }, project.name),
      el("span", { class: "project-meta" }, `${open} 未完成 · ${done} 已完成`),
    );
    const section = el(
      "section",
      { class: `project${project.archived ? " is-archived" : ""}${treeView ? " is-tree" : ""}` },
      head,
      !treeView && project.description ? el("p", { class: "project-desc" }, project.description) : null,
    );

    if (!treeView) {
      // 编辑 / 归档 / 折叠
      const editName = el("input", { type: "text", value: project.name, "aria-label": "项目名称", maxlength: "80" });
      const editDescription = el("input", { type: "text", value: project.description, "aria-label": "项目说明", placeholder: "目标或说明（可选）", maxlength: "200" });
      const editForm = el(
        "form",
        { class: "project-form", hidden: "" },
        editName,
        editDescription,
        el("button", { type: "submit", class: "btn btn-sm btn-primary" }, "保存"),
        el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "取消"),
      );
      editForm.querySelector<HTMLButtonElement>(".btn-ghost")!.addEventListener("click", () => {
        editForm.hidden = true;
        editName.value = project.name;
        editDescription.value = project.description;
      });
      editForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const name = editName.value.trim();
        if (!name) {
          editName.focus();
          return;
        }
        const result = await opts.onCall(["project", "edit", project.id, "--name", name, "--description", editDescription.value.trim()]);
        if (result.ok) editForm.hidden = true;
      });
      const collapse: HTMLButtonElement = el(
        "button",
        {
          class: "icon-btn project-collapse",
          type: "button",
          "aria-expanded": "true",
          "aria-label": `折叠项目「${project.name}」`,
          title: "折叠任务树",
          onclick: (): void => {
            toggleCollapse(section, tree, collapse);
          },
        },
        icon("down", 16),
      );
      head.append(
        el(
          "div",
          { class: "project-actions" },
          el("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => { editForm.hidden = !editForm.hidden; if (!editForm.hidden) editName.focus(); } }, "编辑"),
          el("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => void opts.onCall(["project", project.archived ? "unarchive" : "archive", project.id]) }, project.archived ? "恢复" : "归档"),
          collapse,
        ),
      );
      section.append(projectTrack(done, all.length), editForm);
    }

    section.append(tree);
    board.append(section);
  }

  // —— 未归属项目的任务 ——
  const unassigned = data.tasks.filter((task) => !task.project_id && matchesFilter(task.done, filter));
  if (matchingTreeTaskIds(unassigned, query).size) {
    const tree = renderTree(unassigned, false, "");
    board.append(
      el(
        "section",
        { class: "project is-unassigned" },
        el("div", { class: "project-head" }, el("h3", { class: "project-name" }, "未归属项目"), el("span", { class: "project-meta" }, `${unassigned.filter((task) => !task.done).length} 未完成`)),
        treeView ? null : el("p", { class: "project-desc" }, "先归入项目，任务会更容易形成可推进的路径。"),
        tree,
      ),
    );
  }

  if (!board.querySelector(".project")) {
    board.append(emptyState(query ? "没有符合条件的项目或任务" : "还没有项目", query ? "换个关键词试试。" : "把跨日期的任务归到项目下，就能按结果推进。"));
  }

  const visibleProjects = projects.filter((project) => !project.archived);
  const projectTasks = data.tasks.filter((task) => task.project_id);
  const open = projectTasks.filter((task) => !task.done).length;
  const aside = [
    summarySection("项目摘要", [
      { label: "进行中的项目", value: String(visibleProjects.length) },
      { label: "待完成", value: String(open), tone: open ? "is-alert" : "is-good" },
      { label: "已完成", value: String(projectTasks.length - open), tone: "is-good" },
      { label: "已归档", value: String(data.projects.filter((project) => project.archived).length) },
    ]),
  ];
  return { main: board, aside, count: visibleCount };
}

function toggleCollapse(section: HTMLElement, tree: HTMLElement, button: HTMLElement): void {
  const collapsed = !tree.hidden;
  tree.hidden = collapsed;
  section.classList.toggle("is-collapsed", collapsed);
  button.setAttribute("aria-expanded", String(!collapsed));
  button.title = collapsed ? "展开任务树" : "折叠任务树";
}
