(() => {
  "use strict";

  /* ------------------------------------------------------------------
   * Konfigurace
   * ------------------------------------------------------------------ */

  // Sloupce tabulky za Typem, Názvem a Serverem (před Farmou).
  // copy: true = hodnota jde kliknutím zkopírovat do schránky (Název a Server jsou vždy).
  const FIELDS = [
    { key: "hostname", label: "Hostname", mono: true, copy: true },
    { key: "ip", label: "IP", mono: true, copy: true },
    { key: "dc", label: "DC" },
  ];

  // Pole prohledávaná fulltextem.
  const SEARCH_FIELDS = ["label", "sname", "hostname", "ip", "type", "farm", "dc"];

  const NO_FARM_LABEL = "Bez farmy";
  const NO_DC_VALUE = "__none__";
  const NO_DC_LABEL = "bez DC";
  const EMPTY = "—";

  const COPY_HINT = "Kliknutím zkopírujete";
  const COPY_DONE = "Zkopírováno";
  const COPY_FAILED = "Kopírování selhalo";
  const COPY_FLASH_MS = 1500;

  /* ------------------------------------------------------------------ */

  const str = (value) => (value == null ? "" : String(value).trim());

  // bez diakritiky a malými písmeny
  const normalize = (value) =>
    str(value).normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

  const slug = (value) => normalize(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  // 1 server, 2–4 servery, 5+ serverů
  const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

  // Hledání: čárka/středník = NEBO, mezera uvnitř skupiny = A ZÁROVEŇ.
  // "sA, sB" -> [["sa"], ["sb"]]; "nase1 tor, nase2" -> [["nase1", "tor"], ["nase2"]]
  const parseQuery = (query) =>
    String(query)
      .split(/[,;]/)
      .map((group) => normalize(group).split(/\s+/).filter(Boolean))
      .filter((terms) => terms.length);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // Schránka: Clipboard API (https/localhost), jinak záložně přes skrytou textareu.
  function copyFallback(text) {
    const active = document.activeElement;
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none;";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (error) {
      ok = false;
    }
    area.remove();
    if (active && typeof active.focus === "function") active.focus({ preventScroll: true });
    return ok ? Promise.resolve() : Promise.reject(new Error("execCommand copy failed"));
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(() => copyFallback(text));
    }
    return copyFallback(text);
  }

  function prepare(raw) {
    const server = {};
    Object.entries(raw).forEach(([key, value]) => {
      server[key] = typeof value === "string" ? value.trim() : value;
    });
    // Hlavní název = label ("NASE1 - 2b"), bez labelu se použije sname.
    server._title = str(server.label) || str(server.sname) || EMPTY;
    server._farm = str(server.farm) || NO_FARM_LABEL;
    server._dc = str(server.dc);
    server._type = slug(server.type) || "unknown";
    server._haystack = normalize(SEARCH_FIELDS.map((field) => str(server[field])).join(" "));
    return server;
  }

  /* ------------------------------------------------------------------
   * Dropdown s checkboxy (Farma, DC). Nic nezaškrtnuto = bez filtru.
   * ------------------------------------------------------------------ */

  function createMultiFilter(element, onChange) {
    const toggle = element.querySelector("[data-servers-filter-toggle]");
    const panel = element.querySelector("[data-servers-filter-panel]");
    const list = element.querySelector("[data-servers-filter-options]");
    const clear = element.querySelector("[data-servers-filter-clear]");
    const valueNode = element.querySelector("[data-servers-filter-value]");
    const allLabel = element.dataset.allLabel || "Vše";

    let checkboxes = [];
    let labels = new Map();

    const isOpen = () => !panel.hidden;

    function open(focusFirst) {
      panel.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      if (focusFirst && checkboxes[0]) checkboxes[0].focus();
    }

    function close(focusToggle) {
      if (!isOpen()) return;
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      if (focusToggle) toggle.focus();
    }

    const selected = () =>
      new Set(checkboxes.filter((box) => box.checked).map((box) => box.value));

    toggle.addEventListener("click", () => (isOpen() ? close() : open()));
    toggle.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        open(true);
      }
    });

    // Panel zůstává otevřený, aby šlo zaškrtnout víc položek.
    list.addEventListener("change", () => onChange(selected()));

    clear.addEventListener("click", () => {
      onChange(new Set());
      (checkboxes[0] || toggle).focus();
    });

    element.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isOpen()) {
        event.preventDefault();
        close(true);
        return;
      }
      const index = checkboxes.indexOf(document.activeElement);
      if (index !== -1 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        checkboxes[(index + step + checkboxes.length) % checkboxes.length].focus();
      }
    });

    // Tab mimo filtr zavře panel (relatedTarget null = klik myší, ten řeší handler níže).
    element.addEventListener("focusout", (event) => {
      if (event.relatedTarget && !element.contains(event.relatedTarget)) close();
    });

    document.addEventListener("click", (event) => {
      if (!element.contains(event.target)) close();
    });

    return {
      // options: [{ value, label, count }]
      setOptions(options) {
        labels = new Map(options.map((option) => [option.value, option.label]));
        list.replaceChildren();
        checkboxes = options.map(({ value, label, count }) => {
          const box = el("input");
          box.type = "checkbox";
          box.value = value;
          const row = el("label", "servers-catalog__option");
          row.append(
            box,
            el("span", "servers-catalog__option-label", label),
            el("span", "servers-catalog__option-count", String(count))
          );
          list.appendChild(el("li")).appendChild(row);
          return box;
        });
      },

      // Zahodí hodnoty, které v datech nejsou (např. ze starého odkazu).
      valid(set) {
        return new Set([...set].filter((value) => labels.has(value)));
      },

      // Tlačítko má pevnou šířku: jen "Všechny" nebo "Vybráno [počet]", výčet je v tooltipu.
      sync(set) {
        checkboxes.forEach((box) => {
          box.checked = set.has(box.value);
        });
        // názvy v pořadí voleb, ne v pořadí klikání
        const names = checkboxes.filter((box) => box.checked).map((box) => labels.get(box.value));
        if (names.length === 0) {
          valueNode.textContent = allLabel;
        } else {
          valueNode.replaceChildren(
            "Vybráno",
            el("span", "servers-catalog__field-count", String(names.length))
          );
        }
        toggle.title = names.join(", ");
        toggle.classList.toggle("is-active", set.size > 0);
        clear.hidden = set.size === 0;
      },
    };
  }

  /* ------------------------------------------------------------------ */

  document.querySelectorAll("[data-servers-catalog]").forEach((root) => {
    if (root.dataset.serversReady) return;
    root.dataset.serversReady = "true";

    const input = root.querySelector("[data-servers-search]");
    const clearButton = root.querySelector("[data-servers-clear]");
    const results = root.querySelector("[data-servers-results]");
    const emptyState = root.querySelector("[data-servers-empty]");
    const errorState = root.querySelector("[data-servers-error]");
    const resetButtons = root.querySelectorAll("[data-servers-reset]");

    const state = { query: "", farms: new Set(), dcs: new Set() };
    let servers = [];

    const farmFilter = createMultiFilter(root.querySelector('[data-servers-filter="farm"]'), (set) => {
      state.farms = set;
      update();
    });
    const dcFilter = createMultiFilter(root.querySelector('[data-servers-filter="dc"]'), (set) => {
      state.dcs = set;
      update();
    });

    /* ---------- URL stav ---------- */

    // ?q=…&farm=NASE1&farm=NASE2&dc=BAR
    function readUrl() {
      const params = new URLSearchParams(window.location.search);
      state.query = params.get("q") || "";
      state.farms = new Set(params.getAll("farm").filter(Boolean));
      state.dcs = new Set(params.getAll("dc").filter(Boolean));
    }

    function writeUrl() {
      const params = new URLSearchParams(window.location.search);
      const query = state.query.trim();
      if (query) params.set("q", query);
      else params.delete("q");
      params.delete("farm");
      state.farms.forEach((farm) => params.append("farm", farm));
      params.delete("dc");
      state.dcs.forEach((dc) => params.append("dc", dc));
      const qs = params.toString();
      const url = window.location.pathname + (qs ? "?" + qs : "") + window.location.hash;
      try {
        window.history.replaceState(null, "", url);
      } catch {
        // file:// (lokální náhled) – prohlížeč měnit URL nedovolí, stav jen v paměti
      }
    }

    /* ---------- Volby filtrů ---------- */

    function buildOptions() {
      const farmCounts = new Map();
      const dcCounts = new Map();
      servers.forEach((server) => {
        farmCounts.set(server._farm, (farmCounts.get(server._farm) || 0) + 1);
        const dc = server._dc || NO_DC_VALUE;
        dcCounts.set(dc, (dcCounts.get(dc) || 0) + 1);
      });

      // Farmy v pořadí výskytu v datech, DC abecedně a "bez DC" na konec.
      farmFilter.setOptions(
        [...farmCounts].map(([farm, count]) => ({ value: farm, label: farm, count }))
      );
      const dcs = [...dcCounts.keys()]
        .filter((dc) => dc !== NO_DC_VALUE)
        .sort((a, b) => a.localeCompare(b, "cs"));
      if (dcCounts.has(NO_DC_VALUE)) dcs.push(NO_DC_VALUE);
      dcFilter.setOptions(
        dcs.map((dc) => ({
          value: dc,
          label: dc === NO_DC_VALUE ? NO_DC_LABEL : dc,
          count: dcCounts.get(dc),
        }))
      );
    }

    /* ---------- Ovládací prvky ---------- */

    function hasFilters() {
      return state.query.trim() !== "" || state.farms.size > 0 || state.dcs.size > 0;
    }

    function syncControls() {
      if (input.value !== state.query) input.value = state.query;
      clearButton.hidden = state.query === "";
      farmFilter.sync(state.farms);
      dcFilter.sync(state.dcs);
      // "Zrušit filtry" v liště je vidět vždy, aktivní jen při nějakém filtru.
      const anyActive = hasFilters();
      resetButtons.forEach((button) => {
        if (!button.closest("[data-servers-empty]")) button.disabled = !anyActive;
      });
    }

    /* ---------- Filtrování ---------- */

    function matches(server, groups) {
      if (state.farms.size && !state.farms.has(server._farm)) return false;
      if (state.dcs.size && !state.dcs.has(server._dc || NO_DC_VALUE)) return false;
      return (
        groups.length === 0 ||
        groups.some((terms) => terms.every((term) => server._haystack.includes(term)))
      );
    }

    /* ---------- Render tabulky ---------- */

    function farmTag(server) {
      return el("span", "servers-catalog__farm", server._farm);
    }

    // Hostname/IP se smí zalomit jen za tečkou (<wbr> se na rozdíl od zero-width space nekopíruje).
    function appendBreakable(node, text) {
      text.split(".").forEach((part, index) => {
        if (index > 0) node.append(".", el("wbr"));
        node.append(part);
      });
    }

    // Hodnota jako tlačítko: hover/focus ukáže box a bublinu „Kliknutím zkopírujete“.
    function copyButton(value) {
      const button = el("button", "servers-catalog__copy");
      button.type = "button";
      button.dataset.copy = value;
      button.dataset.tooltip = COPY_HINT;
      button.setAttribute("aria-label", `${value} – kliknutím zkopírujete`);
      appendBreakable(button, value);
      return button;
    }

    function fieldCell(server, field, className) {
      const value = str(server[field.key]);
      const td = el("td", className);
      if (!value) {
        td.textContent = EMPTY;
        td.classList.add("is-empty");
      } else if (field.copy) {
        td.appendChild(copyButton(value));
      } else if (field.mono) {
        appendBreakable(td, value);
      } else {
        td.textContent = value;
      }
      if (field.mono) td.classList.add("is-mono");
      return td;
    }

    // Typ je první: barevný pruh vlevo s nápisem (BATCH/ONLINE…), hlavička bez textu.
    const COLUMNS = [
      { id: "type", label: "Typ", srOnly: true },
      { id: "label", label: "Název" },
      { id: "sname", label: "Server" },
      ...FIELDS.map((field) => ({ id: field.key, label: field.label })),
      { id: "farm", label: "Farma" },
    ];

    function renderTable(farm, list) {
      const wrap = el("div", "servers-catalog__table-wrap");
      const table = el("table", "servers-catalog__table");
      table.appendChild(el("caption", "servers-catalog__sr-only", `Servery farmy ${farm}`));

      const colgroup = el("colgroup");
      COLUMNS.forEach(({ id }) => colgroup.appendChild(el("col", `servers-catalog__col--${id}`)));
      table.appendChild(colgroup);

      const headRow = el("tr");
      COLUMNS.forEach(({ label, srOnly }) => {
        const th = srOnly ? el("th") : el("th", null, label);
        if (srOnly) th.appendChild(el("span", "servers-catalog__sr-only", label));
        th.scope = "col";
        headRow.appendChild(th);
      });
      table.appendChild(el("thead")).appendChild(headRow);

      const tbody = el("tbody");
      list.forEach((server) => {
        const row = el("tr");
        row.dataset.type = server._type;

        row.appendChild(el("td", "servers-catalog__cell-type", server.type || EMPTY));
        // Název (label, případně sname) jde také kopírovat kliknutím.
        const name = el("th", "servers-catalog__cell-name");
        name.scope = "row";
        if (server._title === EMPTY) {
          name.textContent = EMPTY;
          name.classList.add("is-empty");
        } else {
          name.appendChild(copyButton(server._title));
        }
        row.appendChild(name);
        row.appendChild(
          fieldCell(server, { key: "sname", mono: true, copy: true }, "servers-catalog__cell-sname")
        );
        FIELDS.forEach((field) => row.appendChild(fieldCell(server, field)));
        row.appendChild(el("td")).appendChild(farmTag(server));

        tbody.appendChild(row);
      });
      table.appendChild(tbody);

      wrap.appendChild(table);
      return wrap;
    }

    /* ---------- Render výsledků ---------- */

    function groupByFarm(list) {
      const groups = new Map();
      list.forEach((server) => {
        if (!groups.has(server._farm)) groups.set(server._farm, []);
        groups.get(server._farm).push(server);
      });
      return [...groups];
    }

    function render(list) {
      results.replaceChildren();

      groupByFarm(list).forEach(([farm, items]) => {
        const id = "farm-" + slug(farm);
        const section = el("section", "servers-catalog__section");
        section.id = id;
        section.setAttribute("aria-labelledby", id + "-title");

        const heading = el("h2", "servers-catalog__section-title");
        heading.id = id + "-title";
        heading.appendChild(el("span", null, farm));
        const count = el("span", "servers-catalog__section-count", String(items.length));
        count.title = `${items.length} ${plural(items.length, "server", "servery", "serverů")}`;
        heading.appendChild(count);

        section.append(heading, renderTable(farm, items));
        results.appendChild(section);
      });
    }

    function update() {
      const groups = parseQuery(state.query);
      const visible = servers.filter((server) => matches(server, groups));
      render(visible);
      syncControls();
      writeUrl();
      emptyState.hidden = visible.length !== 0;
    }

    /* ---------- Události ---------- */

    input.addEventListener("input", () => {
      state.query = input.value;
      update();
    });

    // Vložený sloupec z Excelu / víc řádků -> hodnoty oddělené čárkou
    // (input by konce řádků jinak zahodil a hodnoty slepil).
    input.addEventListener("paste", (event) => {
      const text = event.clipboardData ? event.clipboardData.getData("text") : "";
      if (!/[\r\n\t]/.test(text)) return;
      event.preventDefault();
      const items = text
        .split(/[\r\n\t]+/)
        .map((item) => item.trim())
        .filter(Boolean)
        .join(", ");
      input.setRangeText(items, input.selectionStart, input.selectionEnd, "end");
      state.query = input.value;
      update();
    });

    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        state.query = "";
        update();
        input.blur();
      }
    });

    clearButton.addEventListener("click", () => {
      state.query = "";
      update();
      input.focus();
    });

    resetButtons.forEach((button) =>
      button.addEventListener("click", () => {
        state.query = "";
        state.farms = new Set();
        state.dcs = new Set();
        update();
      })
    );

    // Kopírování Server/Hostname/IP kliknutím (tlačítka vznikají při každém renderu → delegace).
    const announcer = el("span", "servers-catalog__sr-only");
    announcer.setAttribute("aria-live", "polite");
    root.appendChild(announcer);

    function flash(button, ok) {
      clearTimeout(button._copyTimer);
      button.classList.remove("is-copied", "is-copy-failed");
      button.classList.add(ok ? "is-copied" : "is-copy-failed");
      button.dataset.tooltip = ok ? COPY_DONE : COPY_FAILED;
      button._copyTimer = setTimeout(() => {
        button.classList.remove("is-copied", "is-copy-failed");
        button.dataset.tooltip = COPY_HINT;
      }, COPY_FLASH_MS);
    }

    results.addEventListener("click", (event) => {
      const button = event.target.closest("[data-copy]");
      if (!button || !results.contains(button)) return;
      const value = button.dataset.copy;
      copyText(value).then(
        () => {
          flash(button, true);
          announcer.textContent = `${COPY_DONE}: ${value}`;
        },
        () => {
          flash(button, false);
          announcer.textContent = COPY_FAILED;
        }
      );
    });

    document.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.focus();
        input.select();
      }
    });

    /* ---------- Načtení dat ---------- */

    // Data vkládá Jekyll při buildu (_data/servers.json -> inline JSON), žádný fetch.
    readUrl();
    syncControls();

    try {
      const dataNode = root.querySelector("script[data-servers-data]");
      const data = JSON.parse(dataNode ? dataNode.textContent : "null");
      if (!Array.isArray(data)) {
        throw new Error("Očekáváno pole serverů – zkontrolujte _data/servers.json a parametr data= v include.");
      }
      servers = data.filter((item) => item && typeof item === "object").map(prepare);
      buildOptions();
      state.farms = farmFilter.valid(state.farms);
      state.dcs = dcFilter.valid(state.dcs);
      update();
    } catch (error) {
      console.error("servers-catalog: načtení dat selhalo", error);
      errorState.hidden = false;
      const detail = errorState.querySelector("[data-servers-error-detail]");
      if (detail) detail.textContent = error.message;
    }
  });
})();
