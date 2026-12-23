// Shared chat widget. Mount it into any container with a context (a study
// sheet or an exam). It loads saved history, sends questions to the current AI
// model, and persists the whole conversation. Used by the Study sheets and
// Exam results views.
window.Chat = {
  // opts: { contextType: "sheet"|"exam", contextId: number, heading?: string }
  async mount(container, ctx, opts) {
    const { contextType, contextId } = opts;
    // v34: an account without the chat sees only a conversation it already has.
    const acc = window.api.accountStatus ? await window.api.accountStatus() : null;
    const off = acc && acc.usesAccountAi && acc.plan && acc.plan.off && acc.plan.off.chat;
    if (off && !(await window.api.chatHistory({ contextType, contextId })).length) {
      const box = container.closest(".card");
      if (box && box.children.length === 1) box.remove();
      else container.remove();
      return;
    }
    container.innerHTML = `
      <div class="chat-box">
        <div class="chat-head">
          <span>${ctx.esc(opts.heading || "Ask the AI about this")}</span>
          <button class="link-btn" id="chat-clear">Clear chat</button>
        </div>
        <div class="chat-messages" id="chat-messages"></div>
        ${
          off
            ? `<p class="muted chat-off">${ctx.esc(off)}</p>`
            : `<div class="chat-input-row">
          <textarea id="chat-input" rows="2" placeholder="Ask a question — e.g. 'Why is it &quot;convict of&quot; not &quot;convict for&quot;?'"></textarea>
          <button class="primary" id="chat-send">Send</button>
        </div>`
        }
        <div id="chat-error"></div>
      </div>
    `;

    const messagesEl = container.querySelector("#chat-messages");
    const input = container.querySelector("#chat-input");
    const sendBtn = container.querySelector("#chat-send");
    const errorEl = container.querySelector("#chat-error");

    function bubble(role, content) {
      const div = document.createElement("div");
      div.className = "chat-msg chat-" + role;
      div.innerHTML = `<div class="chat-role">${role === "user" ? "You" : "AI"}</div><div class="chat-text">${ctx.esc(content)}</div>`;
      return div;
    }

    function scrollDown() {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    async function load() {
      const history = await window.api.chatHistory({ contextType, contextId });
      messagesEl.innerHTML = "";
      if (!history.length) {
        messagesEl.innerHTML = `<div class="chat-empty">No messages yet. Ask anything about this ${contextType === "sheet" ? "study sheet" : "exam"}.</div>`;
      } else {
        history.forEach((m) => messagesEl.appendChild(bubble(m.role, m.content)));
      }
      scrollDown();
    }

    async function send() {
      const text = input.value.trim();
      if (!text) return;
      errorEl.innerHTML = "";

      // Optimistically show the user's message.
      if (messagesEl.querySelector(".chat-empty")) messagesEl.innerHTML = "";
      messagesEl.appendChild(bubble("user", text));
      input.value = "";
      const thinking = document.createElement("div");
      thinking.className = "chat-msg chat-assistant";
      thinking.innerHTML = `<div class="chat-role">AI</div><div class="chat-text">${window.Mascot && window.Mascot.wait ? window.Mascot.wait("Thinking…", 36) : '<span class="spinner"></span> thinking…'}</div>`;
      messagesEl.appendChild(thinking);
      scrollDown();
      sendBtn.disabled = true;

      const res = await window.api.chatSend({ contextType, contextId, message: text });
      thinking.remove();
      sendBtn.disabled = false;

      if (res.ok) {
        if (window.Sfx) window.Sfx.play("notify"); // v25: the answer arrived
        messagesEl.appendChild(bubble("assistant", res.reply.content));
        scrollDown();
      } else {
        errorEl.innerHTML = `<div class="banner error">${ctx.esc(res.error)}${hasPage("log") ? ` <span class="text-muted">(see Activity log for detail)</span>` : ""}</div>`;
      }
    }

    if (!off) {
      sendBtn.addEventListener("click", send);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          send();
        }
      });
    }

    container.querySelector("#chat-clear").addEventListener("click", async () => {
      if (!(await window.AppDialog.confirm("The saved chat history for this item will be deleted.", { title: "Clear this conversation?", ok: "Clear", danger: true }))) return;
      await window.api.chatClear({ contextType, contextId });
      await load();
    });

    await load();
  },
};
