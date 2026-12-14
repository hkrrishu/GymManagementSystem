Gym.attendanceProgress = async function ({ $, api, content, signal, toast, onLive }, today) {
  const { esc, icon, empty, field, dateKey, busy, feedback } = Gym;
  const panel = document.createElement("section");
  panel.className = "panel stack";
  panel.innerHTML = '<div class="panel-head"><h2>Attendance goals and achievements</h2>' +
    field("month", "Goal month", today.slice(0, 7), "month", { required: "" }) + '</div><div data-progress class="stack"></div>';
  $("#member-calendar", content).closest(".columns").after(panel);
  const month = $("[name=month]", panel);
  const host = $("[data-progress]", panel);
  let pending;
  let sequence = 0;

  function render(data) {
    const goal = data.monthly;
    const milestones = [...data.badges].sort((a, b) => (b.earnedOn || "").localeCompare(a.earnedOn || ""));
    host.innerHTML = '<div class="columns"><div class="panel"><h3>Monthly attendance goal</h3><p class="mt-2"><strong>' +
      goal.completed + ' / ' + goal.target + '</strong> visits · ' + goal.percentage + '% complete</p>' +
      '<div class="progress mt-2" role="progressbar" aria-label="Monthly attendance progress" aria-valuenow="' + goal.percentage +
      '" aria-valuemin="0" aria-valuemax="100"><span style="--progress:' + goal.percentage + '%"></span></div>' +
      '<p class="muted mt-2">' + goal.remaining + ' visits remaining · ' + goal.openingDays + ' scheduled opening days</p>' +
      (goal.editable && goal.openingDays ? '<form id="attendance-goal" class="stack mt-3">' +
        field("target", "Visits per month", Math.min(goal.target || 1, goal.openingDays), "number",
          { min: 1, max: goal.openingDays, required: "" }) + '<div data-feedback class="form-feedback" role="alert" hidden></div>' +
        '<button class="button secondary">Save goal</button></form>' : '') +
      '</div><div class="panel"><h3>Attendance streaks</h3><dl class="detail-grid"><div><dt>Current streak</dt><dd>' + data.current +
      ' opening days</dd></div><div><dt>Longest streak</dt><dd>' + data.longest +
      ' opening days</dd></div></dl><p class="muted">Scheduled closing days and gym holidays do not interrupt a streak.</p></div></div>' +
      '<h3>Achievements</h3><div class="catalog-grid">' + milestones.map((badge) => {
        const percent = Math.round(badge.progress / badge.target * 100);
        return '<article class="panel attendance-badge ' + (badge.earnedOn ? "earned" : "") + '"><span class="feature-icon">' +
          icon(badge.earnedOn ? "badge-check" : "activity") + '</span><h3>' + esc(badge.title) +
          '</h3><p class="muted mt-2">' + (badge.earnedOn ? "Earned · " + dateKey(badge.earnedOn) :
            "Locked · " + badge.progress + " of " + badge.target) + '</p><div class="progress mt-2" role="progressbar" aria-label="' +
          esc(badge.title) + ' progress" aria-valuenow="' + percent + '" aria-valuemin="0" aria-valuemax="100"><span style="--progress:' +
          percent + '%"></span></div></article>';
      }).join("") + '</div>';
  }

  async function load() {
    pending?.abort();
    pending = new AbortController();
    const current = AbortSignal.any([signal, pending.signal]);
    const version = ++sequence;
    host.innerHTML = '<div class="skeleton"></div>';
    try {
      const data = await api("/attendance/progress?month=" + encodeURIComponent(month.value), { signal: current });
      if (version === sequence) render(data);
    } catch (error) {
      if (!current.aborted && version === sequence) host.innerHTML = empty("Could not load attendance progress", error.message);
    }
  }
  month.addEventListener("change", () => { if (month.value) load(); });
  host.addEventListener("submit", async (event) => {
    if (event.target.id !== "attendance-goal") return;
    event.preventDefault();
    const form = event.target;
    const version = sequence;
    feedback(form);
    try {
      const changed = await busy(event.submitter, () => api("/attendance/goal", {
        method: "PUT", body: { month: month.value, target: Number(form.elements.target.value) },
      }));
      if (!signal.aborted && version === sequence) {
        render(changed);
        toast("Attendance goal saved");
      }
    } catch (error) { feedback(form, error.message); }
  });
  onLive?.(["attendance"], load);
  await load();
};
