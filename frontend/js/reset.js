(() => {
  const { $, api, field, busy, feedback } = Gym;
  const reset = document.body.dataset.screen === "reset-password";
  const token = new URLSearchParams(location.hash.slice(1)).get("token") || "";
  if (reset && location.hash) history.replaceState(null, "", location.pathname);
  const main = $("#main");
  main.innerHTML = '<section class="panel auth-form"><h1>' + (reset ? "Reset password" : "Forgot password") +
    '</h1><form class="stack mt-3">' + (reset ?
      field("password", "New password", "", "password", { minlength: 8, maxlength: 72, required: "", autocomplete: "new-password" }) +
      field("confirmPassword", "Confirm new password", "", "password", { minlength: 8, maxlength: 72, required: "", autocomplete: "new-password" }) :
      field("email", "Account email", "", "email", { required: "", autocomplete: "email" })) +
    '<div data-feedback class="form-feedback" role="alert" hidden></div><p id="reset-result" role="status"></p>' +
    '<button class="button primary">' + (reset ? "Save new password" : "Send reset link") +
    '</button></form><a class="text-link mt-3" href="/login.html">Back to login</a></section>';
  const form = $("form", main);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    feedback(form);
    try {
      const body = Object.fromEntries(new FormData(form));
      if (reset) {
        Gym.validatePassword(body.password);
        if (body.password !== body.confirmPassword) throw new Error("Passwords do not match");
        body.token = token;
      }
      const data = await busy(event.submitter, () => api("/user/" + document.body.dataset.screen, { method: "POST", body }));
      if (reset) return location.replace("/login.html?reset=success");
      form.reset();
      $("#reset-result").textContent = data.message;
    } catch (error) { feedback(form, error.message); }
  });
})();
