(() => {
  const { $, all, reduced } = Gym;
  const gsap = window.gsap;
  if (!gsap) return;
  const media = gsap.matchMedia();
  media.add("(prefers-reduced-motion: no-preference)", () => {
    if (document.body.dataset.page !== "landing") return;
    const timeline = gsap.timeline({ defaults: { ease: "power3.out", clearProps: "transform,opacity" } });
    timeline.from(".hero-line", { yPercent: 107, duration: .8, stagger: .09 })
      .from(".hero-in", { opacity: 0, y: 16, duration: .58, stagger: .07 }, .06);
    for (const element of all("[data-demo-count]")) {
      const counter = { value: 0 };
      timeline.to(counter, {
        value: Number(element.dataset.demoCount), duration: .85,
        onUpdate: () => { element.textContent = (element.dataset.prefix || "") + Math.round(counter.value).toLocaleString("en-IN"); },
      }, .18);
    }
    $("#demo-line")?.classList.add("draw");
    if (!window.ScrollTrigger) return;
    gsap.registerPlugin(ScrollTrigger);
    for (const element of all("[data-reveal]")) {
      gsap.from(element, { opacity: 0.15, y: 18, duration: .67, ease: "power2.out", clearProps: "transform,opacity",
        scrollTrigger: { trigger: element, start: "top 94%", once: true } });
    }
    for (const element of all(".feature-art .progress>span,.bars-demo>span")) {
      gsap.from(element, { scale: 0.18, duration: .8, ease: "power2.out",
        scrollTrigger: { trigger: element.closest(".feature"), start: "top 85%", once: true } });
    }
    const preview = $(".preview-area");
    const flyout = $(".preview-float");
    gsap.to(flyout, {
      y: 9, ease: "sine.inOut", duration: 2.45, yoyo: true, repeat: -1,
      scrollTrigger: { trigger: preview, start: "top bottom", end: "bottom top", toggleActions: "play pause resume pause" },
    });
    gsap.to(preview, {
      y: 19, ease: "none", scrollTrigger: { trigger: ".hero", start: "top top", end: "bottom top", scrub: .7 },
    });
  });
  media.add("(prefers-reduced-motion: no-preference) and (pointer: fine) and (min-width: 821px)", () => {
    if (document.body.dataset.page !== "landing") return;
    let lenis;
    let tick;
    if (window.Lenis && window.ScrollTrigger) {
      lenis = new Lenis({ smoothWheel: true, duration: 1.05 });
      lenis.on("scroll", ScrollTrigger.update);
      tick = (seconds) => lenis.raf(seconds * 1000);
      gsap.ticker.add(tick);
    }
    const controller = new AbortController();
    const options = { signal: controller.signal };
    for (const element of all("[data-tilt],[data-magnetic]")) {
      const tilted = element.hasAttribute("data-tilt");
      const x = gsap.quickTo(element, tilted ? "rotationY" : "x", { duration: .4 });
      const y = gsap.quickTo(element, tilted ? "rotationX" : "y", { duration: .4 });
      element.addEventListener("pointermove", (event) => {
        const rect = element.parentElement.getBoundingClientRect();
        x(Math.max(-1, Math.min(1, (event.clientX - rect.left) / rect.width - .5)) * (tilted ? 8 : 5));
        y(Math.max(-1, Math.min(1, (event.clientY - rect.top) / rect.height - .5)) * (tilted ? -8 : 5));
      }, options);
      element.addEventListener("pointerleave", () => { x(0); y(0); }, options);
    }
    return () => {
      controller.abort();
      if (tick) gsap.ticker.remove(tick);
      lenis?.destroy();
    };
  });

  window.GymMotion = {
    cards(root) {
      if (reduced.matches) return;
      const context = gsap.context(() => {
        if (!root.closest(".workspace-main")) gsap.from(all(".panel,.catalog-card", root), { y: 9, opacity: .5, duration: .3, stagger: .025, clearProps: "transform,opacity" });
        for (const element of all("[data-count]", root)) {
          const counter = { value: 0 };
          gsap.to(counter, { value: Number(element.dataset.count), duration: .58, onUpdate() {
            const value = Math.round(counter.value);
            element.textContent = element.dataset.money ? Gym.money(value) : value.toLocaleString("en-IN");
          } });
        }
        const bar = $(".member-membership .progress>span", root);
        if (bar) gsap.from(bar, { scaleX: 0, duration: .7, ease: "power2.out", clearProps: "transform" });
      }, root);
      return () => context.revert();
    },
  };
})();
