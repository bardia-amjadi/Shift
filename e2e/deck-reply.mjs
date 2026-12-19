// The scripted deck used for the presentation screenshots. Numbers are labelled as demo data.
const deck = {
  title: "How Shift keeps you in control",
  slides: [
    { title: "How Shift keeps you in control", subtitle: "A two-minute tour (scripted demo deck)", notes: "This is a short tour of how approvals work in Shift." },
    { title: "Ask once, review before it happens", bullets: ["Shift plans the work and shows the plan", "Anything that changes your computer waits for your approval", "Reading and searching never needs asking"], notes: "Shift shows its plan first. Commands that could change something wait for you. Reading is always free." },
    { title: "Where approvals land (demo data)", chart: { type: "bar", title: "Demo data: requests by outcome", xLabel: "Day", yLabel: "Requests", series: [
      { name: "Ran at once", points: [{ x: "Mon", y: 12 }, { x: "Tue", y: 18 }, { x: "Wed", y: 9 }, { x: "Thu", y: 22 }] },
      { name: "Needed approval", points: [{ x: "Mon", y: 3 }, { x: "Tue", y: 5 }, { x: "Wed", y: 2 }, { x: "Thu", y: 6 }] } ] }, notes: "These numbers are illustrative only." },
    { title: "The approval flow", diagram: "flowchart LR\n  A[You ask] --> B[Shift plans]\n  B --> C{Changes your computer?}\n  C -- yes --> D[You approve]\n  C -- no --> E[Runs]\n  D --> E", notes: "Anything that changes your computer goes through you first." },
    { title: "Risk levels", table: { columns: ["Action", "Needs approval"], rows: [["Read a file", "No"], ["Run a build", "Yes"], ["git push", "Yes, flagged high risk"]] }, notes: "Pushing code is always flagged high risk." },
  ],
};
export const DECK_FINAL = [
  "Here is a short presentation on how approvals work. Press Present for full screen, or Narrate to have it read aloud.",
  "",
  "```deck",
  JSON.stringify(deck),
  "```",
  "",
  "Ask about any slide and I will go deeper.",
].join("\n");
