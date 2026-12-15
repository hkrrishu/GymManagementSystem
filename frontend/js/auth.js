(() => {
  const { $, icon, field, api, busy, feedback, nextPath, session } = Gym;
  const signup = document.body.dataset.screen === "signup";
  const main = $("#main");
  const params = new URLSearchParams(location.search);
  const next = params.get("next");
  const other = (signup ? "/login.html" : "/signup.html") + (next ? "?next=" + encodeURIComponent(next) : "");
  const password = `<label class="field"><span>Password</span><span class="password-field">
    <input id="auth-password" name="password" type="password" required ${signup ? 'minlength="8"' : ""} maxlength="72" autocomplete="${signup ? "new-password" : "current-password"}">
    <button type="button" class="icon-button" data-password-toggle aria-label="Show password" aria-pressed="false" aria-controls="auth-password">${icon("eye")}</button></span></label>`;

  main.className = "shell auth-layout";
  main.innerHTML = `<aside class="auth-story"><div class="eyebrow"><span class="eyebrow-line"></span> TRAIN. TRACK. TRANSFORM.</div>
    <h2>${signup ? "Make every visit" : "Keep your"}<br><span class="accent">${signup ? "count." : "momentum."}</span></h2>
    <p>${signup ? "Choose a membership, check in at the door, and see your training days add up." : "Your membership, check-ins, and payment history are ready when you are."}</p>
    <div class="compact-demo feature-art auth-example"><span class="float-icon">${icon("calendar-check")}</span><div><b>Attendance calendar</b><small>Check-ins at a glance</small></div></div>
    </aside>
    <section class="auth-form"><h1>${signup ? "Create your account" : "Log in"}</h1>
      <p>${signup ? "Join GymPulse as a gym member." : "Sign in with your email or mobile number."}</p>
      ${!signup && params.get("reset") === "success" ? '<p class="notice success" role="status">Password updated. Log in with your new password.</p>' : ""}
      <form class="stack">
        ${signup ? field("name", "Full name", "", "text", { required: "", maxlength: 80, autocomplete: "name" }) +
          field("email", "Email", "", "email", { required: "", maxlength: 254, autocomplete: "email" }) +
          field("phone", "Indian mobile number", "", "tel", { required: "", maxlength: 16, autocomplete: "tel" }) :
          field("identifier", "Email or mobile number", "", "text", { required: "", maxlength: 254, autocomplete: "username" })}
        ${password}
        ${signup ? "" : '<a href="/forgot-password.html" class="text-link">Forgot password?</a>'}
        <div class="form-feedback" data-feedback role="alert" hidden></div>
        <button type="submit" class="button primary">${signup ? "Create account" : "Log in"} ${icon("arrow-right")}</button>
      </form>
      <p>${signup ? "Already a member?" : "New to GymPulse?"} <a class="text-link" href="${other}">${signup ? "Log in" : "Create an account"}</a></p>
    </section>`;

  const form = $("form", main);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    feedback(form);
    try {
      if (signup) Gym.validatePassword(form.elements.password.value);
      const data = await busy(event.submitter, () => api("/user/" + (signup ? "signup" : "login"), {
        method: "POST", body: Object.fromEntries(new FormData(form)),
      }));
      location.replace(nextPath(next, data.user));
    } catch (error) { feedback(form, error.message); }
  });
  session().then((user) => { if (user) location.replace(nextPath(next, user)); }).catch(() => {});
})();
