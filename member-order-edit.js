(() => {
  const root = document.getElementById("member-order-edit");
  if (!root) return;
  const byId = (id) => root.querySelector(`#${id}`);
  const status = byId("moe-status");
  const otpButton = byId("moe-send-otp");
  const verifyButton = byId("moe-verify-otp");
  const loadButton = byId("moe-load-order");
  const reviewButton = byId("moe-review");
  const applyButton = byId("moe-apply");
  const editor = byId("moe-editor");
  let context = null;
  let acceptedQuote = null;
  let memberOrderClient = null;
  reviewButton.disabled = true;

  const say = (message, kind = "info") => {
    status.textContent = message;
    status.dataset.kind = kind;
  };
  const client = () => {
    if (typeof supabaseClient === "undefined" || !supabaseClient) throw new Error("The order service is still loading. Try again shortly.");
    if (!memberOrderClient) {
      memberOrderClient = window.supabase.createClient(
        supabaseClient.supabaseUrl,
        supabaseClient.supabaseKey,
        { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "ssw_member_order_edit_ephemeral" } },
      );
    }
    return memberOrderClient;
  };
  const input = (label, name, value, type = "text", attrs = "") =>
    `<label class="block text-xs text-stone-300">${label}<input name="${name}" type="${type}" value="${escapeHTML(value ?? "")}" ${attrs} class="mt-1 block w-full rounded border border-oak-700 bg-oak-950 px-3 py-2 text-sm text-stone-100"></label>`;
  const select = (label, name, values, current) =>
    `<label class="block text-xs text-stone-300">${label}<select name="${name}" class="mt-1 block w-full rounded border border-oak-700 bg-oak-950 px-3 py-2 text-sm text-stone-100">${values.map((x) => `<option value="${escapeHTML(x)}" ${x === current ? "selected" : ""}>${escapeHTML(x)}</option>`).join("")}</select></label>`;
  const money = (n) => `$${Number(n || 0).toFixed(2)}`;

  const reviewList = document.getElementById("oot-edit-review-list");
  const reviewStatus = document.getElementById("oot-edit-review-status");
  const refreshReviews = document.getElementById("oot-edit-review-refresh");
  async function loadCoordinatorReviews() {
    if (!reviewList || !reviewStatus || !refreshReviews) return;
    if (typeof userRole !== "undefined" && userRole !== "admin") {
      reviewStatus.textContent = "Active administrator session required.";
      return;
    }
    refreshReviews.disabled = true;
    reviewStatus.textContent = "Loading assigned edit requests…";
    try {
      // Coordinator actions use the site's authenticated admin session. The
      // separate memberOrderClient is intentionally ephemeral and only receives
      // the member's Feature 006 email-OTP session.
      if (!supabaseClient || !supabaseSession?.user) throw new Error("Sign in to the admin portal again, then refresh requests.");
      const { data, error } = await supabaseClient.rpc("list_assigned_oot_order_edit_requests");
      if (error) throw error;
      const rows = data || [];
      reviewList.replaceChildren();
      if (!rows.length) {
        reviewStatus.textContent = "No pending edit requests are assigned to your profile.";
        return;
      }
      for (const row of rows) {
        const card = document.createElement("article");
        card.className = "rounded-lg border border-oak-700 bg-oak-950/70 p-3 space-y-2";
        const requires = row.payment_confirmation_required === true;
        card.innerHTML = `<div class="flex flex-wrap justify-between gap-2 text-xs"><strong class="text-amber-300">${escapeHTML(row.order_reference)}</strong><span>${escapeHTML(row.member_email)}</span></div><p class="text-xs text-stone-300">Current ${money(row.old_total)} · Proposed ${money(row.proposed_total)} · ${escapeHTML(String(row.payment_action || "none").replaceAll("_", " "))}${Number(row.difference_amount) ? ` ${money(row.difference_amount)}` : ""}</p><p class="text-[11px] text-stone-400">${requires ? "Confirm the payment/refund or cancellation resolution below before approving." : "No payment amount change is recorded; coordinator review is still required."}</p><label class="block text-xs">Coordinator note<textarea data-review-note rows="2" maxlength="1000" class="mt-1 block w-full rounded border border-oak-700 bg-oak-900 p-2 text-stone-100" placeholder="Record the payment/refund resolution or review decision"></textarea></label>${requires ? '<label class="flex items-start gap-2 text-xs text-amber-200"><input data-review-confirm type="checkbox" class="mt-0.5"><span>I confirm the payment/refund is resolved, including the refund path for any paid line removal.</span></label>' : ""}<div class="flex flex-wrap justify-end gap-2"><button type="button" data-review-decision="reject" data-request-id="${escapeHTML(row.request_id)}" class="rounded border border-rose-600 px-3 py-2 text-xs text-rose-200">Reject</button><button type="button" data-review-decision="approve" data-request-id="${escapeHTML(row.request_id)}" data-requires-payment="${requires}" class="rounded bg-amber-500 px-3 py-2 text-xs font-bold text-oak-950">Confirm and apply</button></div>`;
        reviewList.append(card);
      }
      reviewStatus.textContent = `${rows.length} assigned request${rows.length === 1 ? "" : "s"} awaiting review.`;
    } catch (e) {
      reviewStatus.textContent = `Could not load requests: ${e.message || String(e)}`;
    } finally { refreshReviews.disabled = false; }
  }
  refreshReviews?.addEventListener("click", loadCoordinatorReviews);
  reviewList?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-review-decision]");
    if (!button) return;
    const card = button.closest("article");
    const approve = button.dataset.reviewDecision === "approve";
    const note = card.querySelector("[data-review-note]").value.trim();
    const confirmed = card.querySelector("[data-review-confirm]")?.checked === true;
    if (approve && note.length < 3) { reviewStatus.textContent = "Enter a coordinator note before confirming."; return; }
    if (approve && button.dataset.requiresPayment === "true" && !confirmed) {
      reviewStatus.textContent = "Confirm payment/refund resolution before approving this edit."; return;
    }
    button.disabled = true;
    try {
      if (!supabaseClient || !supabaseSession?.user) throw new Error("Sign in to the admin portal again before submitting the coordinator decision.");
      const { data, error } = await supabaseClient.rpc("decide_paid_oot_order_edit_reconciliation", {
        p_request_id: button.dataset.requestId,
        p_decision: approve ? "approve" : "reject",
        p_reconciliation_confirmed: confirmed,
        p_note: note || null,
      });
      if (error) throw error;
      reviewStatus.textContent = approve
        ? (data?.status === "applied" ? `Edit applied for ${data.order_reference}.` : `Review result: ${data?.status || "complete"}.`)
        : "Edit request rejected; the member will receive a notice.";
      await loadCoordinatorReviews();
    } catch (e) {
      reviewStatus.textContent = `Could not save decision: ${e.message || String(e)}`;
      button.disabled = false;
    }
  });

  otpButton.addEventListener("click", async () => {
    try {
      const email = byId("moe-email").value.trim();
      if (!email) throw new Error("Enter the email address used for the order.");
      otpButton.disabled = true;
      const { error } = await client().auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
      if (error) throw error;
      say("Check your email for the sign-in code, then enter it below.", "success");
      byId("moe-code").focus();
    } catch (e) { say(e.message || String(e), "error"); }
    finally { otpButton.disabled = false; }
  });

  verifyButton.addEventListener("click", async () => {
    try {
      const email = byId("moe-email").value.trim();
      const token = byId("moe-code").value.trim();
      if (!email || !/^\d{6}$/.test(token)) throw new Error("Enter the six-digit code sent to the order email.");
      verifyButton.disabled = true;
      const { error } = await client().auth.verifyOtp({ email, token, type: "email" });
      if (error) throw error;
      say("Email verified. Enter the order reference to continue.", "success");
    } catch (e) { say(e.message || String(e), "error"); }
    finally { verifyButton.disabled = false; }
  });

  loadButton.addEventListener("click", async () => {
    try {
      const ref = byId("moe-reference").value.trim();
      if (!ref) throw new Error("Enter the order reference from your confirmation.");
      const { data: sessionData } = await client().auth.getSession();
      if (!sessionData?.session?.user?.email_confirmed_at) throw new Error("Verify the order email first.");
      loadButton.disabled = true;
      const { data, error } = await client().rpc("get_member_oot_order_edit_context", { p_order_reference: ref });
      if (error) throw error;
      context = data;
      if (!context?.editable) throw new Error("This order is no longer eligible for online edits. Contact the assigned Shipping Coordinator.");
      renderEditor();
      reviewButton.disabled = false;
      editor.classList.remove("hidden");
      say(`${context.paid_status} / ${context.shipment_status}: review the current lines and save your changes.`, "success");
    } catch (e) { say(e.message || String(e), "error"); }
    finally { loadButton.disabled = false; }
  });

  function renderEditor() {
    const m = context.member || {};
    const d = context.destination || {};
    const releaseRows = (context.releases || []).map((x) =>
      `<label class="grid grid-cols-[1fr_6rem] gap-3 items-center rounded border border-oak-700 p-2 text-xs"><span>${escapeHTML(x.code)} · ${escapeHTML(x.name)}<small class="block text-stone-400">${money(x.unit_price)} each · available up to ${Number(x.max_quantity || 0)}</small></span><input data-release="${escapeHTML(x.id)}" type="number" min="0" max="${Number(x.max_quantity || 0)}" step="1" value="${Number(x.quantity || 0)}" class="w-full rounded border border-oak-700 bg-oak-950 px-2 py-2 text-sm"></label>`).join("");
    const priorRows = (context.prior_picks || []).map((x) =>
      `<label class="grid grid-cols-[1fr_6rem] gap-3 items-center rounded border border-oak-700 p-2 text-xs"><span>${escapeHTML(x.code)} · ${escapeHTML(x.name)}<small class="block text-stone-400">${money(x.unit_price)} each · available up to ${Number(x.max_quantity || 0)}</small></span><input data-prior="${escapeHTML(x.id)}" type="number" min="0" max="${Number(x.max_quantity || 0)}" step="1" value="${Number(x.quantity || 0)}" class="w-full rounded border border-oak-700 bg-oak-950 px-2 py-2 text-sm"></label>`).join("");
    const platforms = context.payment_platforms || [m.payment_platform].filter(Boolean);
    editor.innerHTML = `<div class="space-y-4">
      <div><h3 class="font-semibold text-amber-300">${escapeHTML(context.order_reference)}</h3><p class="text-xs text-stone-400">${escapeHTML(context.paid_status)} · ${escapeHTML(context.shipment_status)}</p></div>
      <fieldset class="space-y-2"><legend class="mb-2 text-sm font-semibold text-stone-200">Current releases</legend>${releaseRows}</fieldset>
      <fieldset class="space-y-2"><legend class="mb-2 text-sm font-semibold text-stone-200">Prior picks</legend>${priorRows || '<p class="text-xs text-stone-400">No prior picks are currently available.</p>'}</fieldset>
      <div class="grid gap-3 sm:grid-cols-2">
        ${input("Member name", "member_name", m.fb_full_name)}${input("Phone", "phone", m.phone, "tel")}
        ${select("Fulfillment", "fulfillment_method", context.member?.referral_source === "BRTC" ? ["Ship"] : ["Ship", "Mule/Proxy"], m.fulfillment_method)}
        ${select("Payment platform", "payment_platform", platforms, m.payment_platform)}
        ${input("Recipient first name", "first_name", d.first_name)}${input("Recipient last name", "last_name", d.last_name)}
        ${input("Street", "street", d.street)}${input("Unit", "unit", d.unit)}
        ${input("City", "city", d.city)}${input("State", "state", d.state, "text", 'maxlength="2"')}
        ${input("ZIP code", "zip", d.zip)}
      </div>
      <label class="block text-xs text-stone-300">Mule/Proxy handoff notes<textarea name="handoff_notes" rows="2" class="mt-1 block w-full rounded border border-oak-700 bg-oak-950 px-3 py-2 text-sm text-stone-100">${escapeHTML(m.handoff_notes || "")}</textarea></label>
      <p class="rounded border border-amber-800/70 bg-amber-950/30 p-3 text-xs text-amber-100">Paid changes are reviewed by the assigned Shipping Coordinator. Removing a paid line preserves its payment history and requires payment/refund resolution before the change is applied.</p>
      <section id="moe-quote" class="hidden rounded border border-sky-700/60 bg-oak-950 p-3 text-sm"></section>
    </div>`;
    acceptedQuote = null;
    applyButton.disabled = true;
  }

  function collectEdit() {
    const form = editor;
    const get = (name) => form.querySelector(`[name="${name}"]`)?.value?.trim() || "";
    return {
      releases: [...form.querySelectorAll("[data-release]")].map((el) => ({ id: el.dataset.release, quantity: Number(el.value) })),
      prior_picks: [...form.querySelectorAll("[data-prior]")].map((el) => ({ id: el.dataset.prior, quantity: Number(el.value) })),
      fulfillment_method: get("fulfillment_method"), payment_platform: get("payment_platform"),
      member_name: get("member_name"), phone: get("phone"), handoff_notes: get("handoff_notes"),
      destination: { first_name: get("first_name"), last_name: get("last_name"), street: get("street"), unit: get("unit"), city: get("city"), state: get("state"), zip: get("zip") },
    };
  }

  editor.addEventListener("input", () => {
    if (!context) return;
    acceptedQuote = null;
    applyButton.disabled = true;
    const quote = byId("moe-quote");
    if (quote) {
      quote.classList.add("hidden");
      quote.textContent = "";
    }
    say("Order details changed. Review the updated total again before saving.");
  });
  editor.addEventListener("change", () => {
    if (!context) return;
    acceptedQuote = null;
    applyButton.disabled = true;
    byId("moe-quote")?.classList.add("hidden");
  });

  reviewButton.addEventListener("click", async () => {
    try {
      reviewButton.disabled = true;
      const edit = collectEdit();
      const { data, error } = await client().rpc("review_member_oot_order_edit", {
        p_order_reference: context.order_reference,
        p_expected_fingerprint: context.order_fingerprint,
        p_edit: edit,
      });
      if (error) throw error;
      acceptedQuote = { edit, quote: data };
      const box = byId("moe-quote");
      box.classList.remove("hidden");
      box.textContent = `Current total ${money(data.old_total)} · Updated total ${money(data.new_total)} · ${data.payment_action.replaceAll("_", " ")}${Number(data.difference) ? ` ${money(data.difference)}` : ""}.`;
      applyButton.disabled = false;
      say(context.paid_status === "Paid" ? "Quote reviewed. Submitting sends it to the assigned Shipping Coordinator." : "Quote reviewed. Select Save changes to apply it.", "success");
    } catch (e) { acceptedQuote = null; applyButton.disabled = true; say(e.message || String(e), "error"); }
    finally { reviewButton.disabled = false; }
  });

  applyButton.addEventListener("click", async () => {
    if (!acceptedQuote) return;
    try {
      applyButton.disabled = true;
      let result;
      if (context.paid_status === "Paid") {
        const { data, error } = await client().rpc("submit_paid_oot_order_edit_for_reconciliation", {
          p_order_reference: context.order_reference,
          p_expected_fingerprint: context.order_fingerprint,
          p_edit: acceptedQuote.edit,
        });
        if (error) throw error;
        result = data;
      } else {
        const { data, error } = await client().rpc("apply_unpaid_member_oot_order_edit", {
          p_order_reference: context.order_reference,
          p_expected_fingerprint: context.order_fingerprint,
          p_edit: acceptedQuote.edit,
        });
        if (error) throw error;
        result = data;
      }
      editor.classList.add("hidden");
      say(result?.status === "applied"
        ? "Your order changes were saved. A confirmation email is on the way."
        : "Your request was sent to the assigned Shipping Coordinator for review.", "success");
    } catch (e) { applyButton.disabled = false; say(e.message || String(e), "error"); }
  });

  const linkedReference = new URLSearchParams(window.location.search).get("edit_order_ref");
  if (linkedReference && /^SSW-\d{4}-\d{6,}$/.test(linkedReference)) {
    byId("moe-reference").value = linkedReference;
    say("Order reference loaded from your email. Verify the email used for the order, then load it.");
    root.scrollIntoView({ behavior: "smooth", block: "start" });
  }
})();
