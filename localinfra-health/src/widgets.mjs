// The umbrelOS home-screen widgets: umbrelOS draws these itself (same glass look as the built-in
// widgets). Each takes snapshot (() -> Promise of the container snapshot) and the refresh interval.
import { STATES, totals } from "./containers.mjs";

export async function projectsWidget(snapshot, refresh) {
  try {
    const { projects, containers, counts } = await snapshot();
    return {
      type: "list-emoji",
      refresh,
      link: "",
      count: counts.ok + "/" + containers.length,
      items: projects.length
        ? projects.map((p) => ({
            emoji: STATES[p.state].emoji,
            text: p.name + " " + p.ok + "/" + p.containers.length,
          }))
        : [{ emoji: "🫙", text: "No containers of yours yet" }],
    };
  } catch (error) {
    return {
      type: "list-emoji",
      refresh,
      link: "",
      count: "?",
      items: [{ emoji: "❗", text: "Docker unavailable: " + error.message }],
    };
  }
}

// Same shape as the native "Live Usage" widget: three pill cells with an icon
// (any Tabler icon name), a label and a value
export async function summaryWidget(snapshot, refresh) {
  let stats = null;
  try {
    stats = totals(await snapshot());
  } catch {
    // shown as dashes below
  }
  const issues = stats ? stats.issues : null;
  return {
    type: "three-stats",
    refresh,
    link: "",
    items: [
      { icon: "box", subtext: "Containers", text: stats ? stats.okContainers + "/" + stats.containers : "–" },
      { icon: "stack-2", subtext: "Projects", text: stats ? stats.okProjects + "/" + stats.projects : "–" },
      {
        icon: issues === 0 ? "shield-check" : "alert-triangle",
        subtext: "Issues",
        text: issues === null ? "–" : String(issues),
      },
    ],
  };
}

// Two rings that fill up with the healthy share of containers and projects
export async function gaugesWidget(snapshot, refresh) {
  let stats = null;
  try {
    stats = totals(await snapshot());
  } catch {
    // empty rings below
  }
  const ring = (title, ok, total) => ({
    title,
    text: stats ? ok + "/" + total : "–",
    progress: stats && total > 0 ? Number((ok / total).toFixed(2)) : 0,
  });
  return {
    type: "two-stats-with-guage", // sic: umbrelOS spells it this way
    refresh,
    link: "",
    items: [
      ring("Containers", stats?.okContainers, stats?.containers),
      ring("Projects", stats?.okProjects, stats?.projects),
    ],
  };
}
