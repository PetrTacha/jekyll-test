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

  // Export: vlastnosti v pořadí tabulky; další klíče z dat se přidají na konec samy.
  const EXPORT_FIELDS = [
    { key: "label", label: "Název" },
    { key: "sname", label: "Server" },
    { key: "hostname", label: "Hostname" },
    { key: "ip", label: "IP" },
    { key: "type", label: "Typ" },
    { key: "farm", label: "Farma" },
    { key: "dc", label: "DC" },
  ];
  const EXPORT_DELIMITERS = { comma: ",", semicolon: ";", tab: String.fromCharCode(9) };
  const EXPORT_STORAGE_KEY = "servers-catalog:export";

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
  // Při otevřeném modalu je zbytek stránky inert -> textarea musí být uvnitř dialogu.
  function copyFallback(text) {
    const active = document.activeElement;
    const host = (active && active.closest && active.closest("dialog[open]")) || document.body;
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none;";
    host.appendChild(area);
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

  /* ------------------------------------------------------------------
   * Export (JSON / CSV) v modalu <dialog>
   * ------------------------------------------------------------------ */

  const exportValue = (server, key) => (server[key] == null ? "" : server[key]);

  function toJson(list, keys) {
    const rows = list.map((server) =>
      Object.fromEntries(keys.map((key) => [key, exportValue(server, key)]))
    );
    return JSON.stringify(rows, null, 2);
  }

  // RFC 4180: do uvozovek jen když je potřeba (oddělovač, uvozovka, konec řádku), " -> "".
  function csvCell(value, delimiter) {
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    return text.includes(delimiter) || /["\r\n]/.test(text)
      ? '"' + text.replace(/"/g, '""') + '"'
      : text;
  }

  function toCsv(list, keys, delimiter) {
    const line = (values) => values.map((value) => csvCell(value, delimiter)).join(delimiter);
    return [line(keys), ...list.map((server) => line(keys.map((key) => exportValue(server, key))))].join(
      "\r\n"
    );
  }

  const sizeFormat = new Intl.NumberFormat("cs", { maximumFractionDigits: 1 });

  function formatSize(text) {
    const bytes = new Blob([text]).size;
    return bytes < 1024 ? `${bytes} B` : `${sizeFormat.format(bytes / 1024)} kB`;
  }

  const records = (n) => `${n} ${plural(n, "záznam", "záznamy", "záznamů")}`;

  function loadExportPrefs() {
    try {
      return JSON.parse(window.localStorage.getItem(EXPORT_STORAGE_KEY)) || {};
    } catch {
      return {};
    }
  }

  function saveExportPrefs(prefs) {
    try {
      window.localStorage.setItem(EXPORT_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // soukromé okno / zakázané úložiště – volby se jen nezapamatují
    }
  }

  // Vrací { setFields(fields), open(list, summary, opener), isOpen() }.
  // list = servery v pořadí, v jakém se mají exportovat (velký export = vše vyfiltrované).
  function createExportDialog(dialog) {
    const q = (selector) => dialog.querySelector(selector);
    const fieldList = q("[data-servers-export-fields]");
    const output = q("[data-servers-export-output]");
    const meta = q("[data-servers-export-meta]");
    const summaryNode = q("[data-servers-export-summary]");
    const status = q("[data-servers-export-status]");
    const copyButton = q("[data-servers-export-copy]");
    const copyLabel = q("[data-servers-export-copy-label]");
    const delimiterGroup = q("[data-servers-export-delimiter]");
    const formatInputs = [...dialog.querySelectorAll("[data-servers-export-format]")];
    const delimiterInputs = [...dialog.querySelectorAll("[data-servers-export-delimiter-option]")];
    const html = document.documentElement;

    const prefs = loadExportPrefs();
    let list = [];
    let fieldBoxes = [];
    let result = "";
    let opener = null;
    let copyTimer = 0;
    let pressedOnBackdrop = false;
    let savedOverflow = null;

    const checkedValue = (inputs) => (inputs.find((input) => input.checked) || inputs[0]).value;
    const format = () => checkedValue(formatInputs);
    const selectedKeys = () => fieldBoxes.filter((box) => box.checked).map((box) => box.value);

    function check(inputs, value) {
      const match = inputs.find((input) => input.value === value);
      if (match) match.checked = true;
    }
    check(formatInputs, prefs.format);
    check(delimiterInputs, prefs.delimiter);

    function save() {
      saveExportPrefs({
        format: format(),
        delimiter: checkedValue(delimiterInputs),
        // ukládají se vypnuté vlastnosti -> nové pole v datech je zapnuté
        off: fieldBoxes.filter((box) => !box.checked).map((box) => box.value),
      });
    }

    function resetCopy() {
      clearTimeout(copyTimer);
      copyButton.classList.remove("is-copied", "is-copy-failed");
      copyLabel.textContent = "Zkopírovat";
      status.textContent = "";
      status.classList.remove("is-ok", "is-error");
    }

    function refresh() {
      const keys = selectedKeys();
      const isCsv = format() === "csv";
      delimiterGroup.hidden = !isCsv;
      resetCopy();

      if (!keys.length) {
        result = "";
        output.value = "";
        output.placeholder = "Vyberte alespoň jednu vlastnost.";
        meta.textContent = "";
        copyButton.disabled = true;
        return;
      }

      result = isCsv
        ? toCsv(list, keys, EXPORT_DELIMITERS[checkedValue(delimiterInputs)] || ",")
        : toJson(list, keys);
      output.value = result;
      meta.textContent = `${records(list.length)} · ${formatSize(result)}`;
      copyButton.disabled = false;
    }

    function flashCopy(ok, message) {
      resetCopy();
      copyButton.classList.add(ok ? "is-copied" : "is-copy-failed");
      copyLabel.textContent = ok ? COPY_DONE : COPY_FAILED;
      status.textContent = message;
      status.classList.add(ok ? "is-ok" : "is-error");
      copyTimer = setTimeout(() => {
        copyButton.classList.remove("is-copied", "is-copy-failed");
        copyLabel.textContent = "Zkopírovat";
      }, COPY_FLASH_MS);
    }

    dialog.addEventListener("change", (event) => {
      if (!event.target.matches("input")) return;
      refresh();
      save();
    });

    function setAll(checked) {
      fieldBoxes.forEach((box) => {
        box.checked = checked;
      });
      refresh();
      save();
    }
    q("[data-servers-export-all]").addEventListener("click", () => setAll(true));
    q("[data-servers-export-none]").addEventListener("click", () => setAll(false));

    copyButton.addEventListener("click", () => {
      const label = `${records(list.length)} (${format().toUpperCase()})`;
      copyText(result).then(
        () => flashCopy(true, `${COPY_DONE}: ${label}`),
        () => {
          flashCopy(false, "Označte data a zkopírujte je ručně (Ctrl + C).");
          output.focus();
          output.select();
        }
      );
    });

    // Klik na backdrop zavře; jen když začal i skončil mimo obsah (ne při tažení výběru z textarey).
    dialog.addEventListener("mousedown", (event) => {
      pressedOnBackdrop = event.target === dialog;
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog && pressedOnBackdrop) dialog.close();
      pressedOnBackdrop = false;
    });

    dialog.addEventListener("close", () => {
      if (savedOverflow !== null) {
        html.style.overflow = savedOverflow.overflow;
        html.style.paddingRight = savedOverflow.paddingRight;
        savedOverflow = null;
      }
      resetCopy();
      if (opener && typeof opener.focus === "function") opener.focus();
    });

    return {
      // fields: [{ key, label }] v pořadí výstupu
      setFields(fields) {
        const off = new Set(Array.isArray(prefs.off) ? prefs.off : []);
        fieldList.replaceChildren();
        fieldBoxes = fields.map(({ key, label }) => {
          const box = el("input");
          box.type = "checkbox";
          box.value = key;
          box.checked = !off.has(key);
          const row = el("label", "servers-catalog__export-field");
          row.append(box, el("span", null, label), el("span", "servers-catalog__export-key", key));
          fieldList.appendChild(el("li")).appendChild(row);
          return box;
        });
      },

      open(items, summary, from) {
        list = items;
        opener = from || document.activeElement;
        summaryNode.textContent = summary;
        refresh();
        if (dialog.open) return;
        // stránka pod modalem neroluje; šířka scrollbaru se vyrovná, aby obsah neposkočil
        const scrollbar = window.innerWidth - html.clientWidth;
        savedOverflow = { overflow: html.style.overflow, paddingRight: html.style.paddingRight };
        html.style.overflow = "hidden";
        if (scrollbar > 0) html.style.paddingRight = `${scrollbar}px`;
        dialog.showModal();
        output.scrollTop = 0;
        output.scrollLeft = 0;
      },

      isOpen: () => dialog.open,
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
    const exportButton = root.querySelector("[data-servers-export]");
    const exportCount = root.querySelector("[data-servers-export-count]");
    const exportDialog = root.querySelector("[data-servers-export-dialog]");
    const exporter = exportButton && exportDialog ? createExportDialog(exportDialog) : null;

    const state = { query: "", farms: new Set(), dcs: new Set() };
    let servers = [];
    let exportList = []; // zobrazené servery v pořadí tabulky (bez filtru = všechny)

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

    // farms: výsledek groupByFarm()
    function render(farms) {
      results.replaceChildren();

      farms.forEach(([farm, items]) => {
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
      const terms = parseQuery(state.query);
      const visible = servers.filter((server) => matches(server, terms));
      const farms = groupByFarm(visible);
      render(farms);
      exportList = farms.flatMap(([, items]) => items);
      syncControls();
      syncExport();
      writeUrl();
      emptyState.hidden = visible.length !== 0;
    }

    /* ---------- Export ---------- */

    function syncExport() {
      if (!exportButton) return;
      exportCount.textContent = String(exportList.length);
      exportButton.disabled = exportList.length === 0;
    }

    // "Všech 40 serverů" / "4 z 40 serverů · filtr: farma NASE1, DC BAR"
    function exportSummary() {
      const total = servers.length;
      if (!hasFilters()) {
        if (total === 1) return "1 server";
        return total >= 2 && total <= 4 ? `Všechny ${total} servery` : `Všech ${total} serverů`;
      }
      const parts = [];
      const query = state.query.trim();
      if (query) parts.push(`hledání „${query}“`);
      if (state.farms.size) parts.push(`farma ${[...state.farms].join(", ")}`);
      if (state.dcs.size) {
        const dcs = [...state.dcs].map((dc) => (dc === NO_DC_VALUE ? NO_DC_LABEL : dc));
        parts.push(`DC ${dcs.join(", ")}`);
      }
      const of = plural(total, "serveru", "serverů", "serverů");
      return `${exportList.length} z ${total} ${of} · filtr: ${parts.join(", ")}`;
    }

    // Vlastnosti k exportu: známé v pořadí tabulky (jen ty, co v datech jsou) + ostatní klíče z dat.
    function exportFields(data) {
      const present = new Set();
      data.forEach((item) => Object.keys(item).forEach((key) => present.add(key)));
      const known = new Set(EXPORT_FIELDS.map((field) => field.key));
      const extra = [...present]
        .filter((key) => !known.has(key) && !key.startsWith("_"))
        .map((key) => ({ key, label: key }));
      return [...EXPORT_FIELDS.filter((field) => present.has(field.key)), ...extra];
    }

    if (exporter) {
      exportButton.addEventListener("click", () =>
        exporter.open(exportList, exportSummary(), exportButton)
      );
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
        if (exporter && exporter.isOpen()) return; // pod modalem je stránka inert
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
      const items = data.filter((item) => item && typeof item === "object");
      servers = items.map(prepare);
      buildOptions();
      if (exporter) exporter.setFields(exportFields(items));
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
