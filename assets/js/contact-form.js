(() => {
  const form = document.querySelector("[data-contact-form]");
  if (!form) return;

  const statusEl = form.querySelector("[data-contact-status]");
  const submitBtn = form.querySelector("[type='submit']");
  const honey = form.querySelector("[name='_honey']");
  const endpoint = form.getAttribute("data-endpoint");
  if (!statusEl || !submitBtn || !endpoint) return;

  const setStatus = (kind, text) => {
    statusEl.className = "form-status" + (kind ? " " + kind : "");
    statusEl.textContent = text;
  };

  const field = (name) => {
    const el = form.elements.namedItem(name);
    return el && "value" in el ? el.value.trim() : "";
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    if (honey && honey.value) {
      form.reset();
      setStatus("success", "已发送。");
      return;
    }

    const name = field("name");
    const email = field("email");
    const message = field("message");
    const subject = field("_subject") || "来自 single5240 关于页";

    submitBtn.disabled = true;
    setStatus("info", "正在发送…");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({
          name,
          email,
          message,
          _subject: subject,
          _replyto: email,
          _captcha: "false",
          _template: "box",
          page: location.href
        })
      });
      const data = await response.json().catch(() => ({}));
      const detail = String(data.message || "");
      if (!response.ok || String(data.success) === "false") {
        if (/activat/i.test(detail)) {
          setStatus("error", "发送通道还要站长在邮箱里确认一次，确认后就可以从这里直接发出。你写的内容还在。");
        } else {
          setStatus("error", "没有发出去。正文还在，可以再试一次。");
        }
        return;
      }
      form.reset();
      setStatus("success", "已发送到 jwslove40@163.com。");
    } catch {
      setStatus("error", "没有连上发送服务。正文还在，可以再试一次。");
    } finally {
      submitBtn.disabled = false;
    }
  });
})();
