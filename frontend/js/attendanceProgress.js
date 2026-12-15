Gym.attendanceProgress = async function ({ $, api, dialog, signal, toast, onLive }, today) {
  const { esc, icon, empty, field, dateKey, busy, feedback } = Gym;
  const progress = $("[data-goal-progress]");
  let summary;
  let refreshDetails;

  function showSummary(data) {
    summary = data;
    const goal = data.monthly;
    $("[data-current-streak]").textContent = data.current + (data.current === 1 ? " day" : " days");
    $("[data-best-streak]").textContent = data.longest + (data.longest === 1 ? " day" : " days");
    $("[data-goal-count]").textContent = goal.completed + " / " + goal.target + " visits";
    $("[data-goal-percent]").textContent = goal.percentage + "%";
    progress.setAttribute("aria-valuenow", goal.percentage);
    progress.setAttribute("aria-valuetext", goal.completed + " of " + goal.target + " visits");
    progress.style.setProperty("--progress", goal.percentage + "%");
    $("[data-goal-message]").textContent = !goal.openingDays ? "No opening days are scheduled this month." :
      !goal.remaining ? "Monthly goal reached." : goal.remaining + (goal.remaining === 1 ? " visit" : " visits") + " to reach your goal.";
  }

  async function refresh() {
    try { showSummary(await api("/attendance/progress")); }
    catch {
      if (!signal.aborted && !summary) $("[data-goal-message]").textContent = "Attendance progress is unavailable.";
    }
  }

  $("[data-attendance-details]").addEventListener("click", () => {
    const modal = dialog("Goals & achievements",
      field("month", "Goal month", summary?.monthly.month || today.slice(0, 7), "month", { required: "" }) +
      '<div data-progress class="stack mt-3"><div class="skeleton"></div></div>', "wide");
    const month = $("[name=month]", modal);
    const host = $("[data-progress]", modal);
    let pending;
    let revision = 0;
    let saving = false;

    function render(data) {
      const goal = data.monthly;
      const milestones = [...data.badges].sort((a, b) => (b.earnedOn || "").localeCompare(a.earnedOn || ""));
      host.innerHTML = '<section class="panel"><h3>Monthly attendance goal</h3><p class="mt-2"><strong>' +
        goal.completed + ' / ' + goal.target + '</strong> visits · ' + goal.percentage + '% complete</p>' +
        '<div class="progress mt-2" role="progressbar" aria-label="Monthly attendance progress" aria-valuenow="' + goal.percentage +
        '"><span style="--progress:' + goal.percentage + '%"></span></div><p class="muted mt-2">' +
        goal.remaining + ' visits remaining · ' + goal.openingDays + ' scheduled opening days</p>' +
        (goal.editable && goal.openingDays ? '<form id="attendance-goal" class="stack mt-3">' +
          field("target", "Visits per month", Math.min(goal.target || 1, goal.openingDays), "number",
            { min: 1, max: goal.openingDays, required: "" }) + '<div data-feedback class="form-feedback" role="alert" hidden></div>' +
          '<button class="button secondary">Save goal</button></form>' : '') +
        '</section><h3>Achievements</h3><div class="catalog-grid">' + milestones.map((badge) => {
          const percent = Math.round(badge.progress / badge.target * 100);
          return '<article class="panel attendance-badge ' + (badge.earnedOn ? "earned" : "") + '" data-tone="' +
            (badge.earnedOn ? "training" : "neutral") + '"><span class="feature-icon">' +
            icon(badge.earnedOn ? "badge-check" : "activity") + '</span><h3>' + esc(badge.title) +
            '</h3><p class="muted mt-2">' + (badge.earnedOn ? "Earned · " + dateKey(badge.earnedOn) :
              "Locked · " + badge.progress + " of " + badge.target) + '</p><div class="progress mt-2" role="progressbar" aria-label="' +
            esc(badge.title) + ' progress" aria-valuenow="' + percent + '"><span style="--progress:' +
            percent + '%"></span></div></article>';
        }).join("") + '</div>';
    }

    async function load() {
      if (!month.value || saving) return;
      pending?.abort();
      pending = new AbortController();
      const current = AbortSignal.any([signal, pending.signal]);
      const version = ++revision;
      host.setAttribute("aria-busy", "true");
      try {
        const data = await api("/attendance/progress?month=" + encodeURIComponent(month.value), { signal: current });
        if (!current.aborted && version === revision) render(data);
      } catch (error) {
        if (!current.aborted && version === revision) host.innerHTML = empty("Could not load attendance progress", error.message);
      } finally {
        if (version === revision) host.removeAttribute("aria-busy");
      }
    }

    refreshDetails = load;
    modal.addEventListener("close", () => {
      pending?.abort();
      refreshDetails = undefined;
    }, { once: true });
    month.addEventListener("change", load);
    host.addEventListener("submit", async (event) => {
      if (event.target.id !== "attendance-goal") return;
      event.preventDefault();
      if (saving || host.getAttribute("aria-busy") === "true") return;
      const form = event.target;
      feedback(form);
      saving = true;
      month.disabled = true;
      try {
        const changed = await busy(event.submitter, () => api("/attendance/goal", {
          method: "PUT", body: { month: month.value, target: Number(form.elements.target.value) },
        }));
        if (signal.aborted) return;
        if (modal.open) render(changed);
        if (changed.monthly.month === summary?.monthly.month) showSummary(changed);
        else await refresh();
        toast("Attendance goal saved");
      } catch (error) { feedback(form, error.message); }
      finally { saving = false; month.disabled = false; }
    });
    load();
  });

  onLive(["attendance", "gym"], () => Promise.all([refresh(), refreshDetails?.()]));
  await refresh();
};
