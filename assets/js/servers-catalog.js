(() => {
  "use strict";

  /* ------------------------------------------------------------------
   * Konfigurace
   * ------------------------------------------------------------------ */

  // Sloupce tabulky za Název, Server a Typ (před Farmou).
  const FIELDS = [
    { key: "hostname", label: "Hostname", mono: true },
    { key: "ip", label: "IP", mono: true },
    { key: "dc", label: "DC" },
  ];

  // Pole prohledávaná fulltextem.
  const SEARCH_FIELDS = ["label", "sname", "hostname", "ip", "type", "farm", "dc"];

  const NO_FARM_LABEL = "Bez farmy";
  const NO_DC_VALUE = "__none__";
  const NO_DC_LABEL = "bez DC";
  const EMPTY = "—";

  /* ------------------------------------------------------------------ */

  const str = (value) => (value == null ? "" : String(value).trim());

  // bez diakritiky a malými písmeny
  const normalize = (value) =>
    str(value).normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

  const slug = (value) => normalize(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  // 1 server, 2–4 servery, 5+ serverů
  const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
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

  document.querySelectorAll("[data-servers-catalog]").forEach((root) => {
    if (root.dataset.serversReady) return;
    root.dataset.serversReady = "true";

    const input = root.querySelector("[data-servers-search]");
    const clearButton = root.querySelector("[data-servers-clear]");
    const farmSelect = root.querySelector("[data-servers-farm]");
    const dcSelect = root.querySelector("[data-servers-dc]");
    const farmField = root.querySelector('[data-servers-field="farm"]');
    const dcField = root.querySelector('[data-servers-field="dc"]');
    const status = root.querySelector("[data-servers-status]");
    const results = root.querySelector("[data-servers-results]");
    const emptyState = root.querySelector("[data-servers-empty]");
    const errorState = root.querySelector("[data-servers-error]");
    const resetButtons = root.querySelectorAll("[data-servers-reset]");

    const state = { query: "", farm: "", dc: "" };
    let servers = [];

    /* ---------- URL stav ---------- */

    function readUrl() {
      const params = new URLSearchParams(window.location.search);
      state.query = params.get("q") || "";
      state.farm = params.get("farm") || "";
      state.dc = params.get("dc") || "";
    }

    function writeUrl() {
      const params = new URLSearchParams(window.location.search);
      const set = (key, value) => (value ? params.set(key, value) : params.delete(key));
      set("q", state.query.trim());
      set("farm", state.farm);
      set("dc", state.dc);
      const qs = params.toString();
      const url = window.location.pathname + (qs ? "?" + qs : "") + window.location.hash;
      try {
        window.history.replaceState(null, "", url);
      } catch {
        // file:// (lokální náhled) – prohlížeč měnit URL nedovolí, stav jen v paměti
      }
    }

    /* ---------- Volby selectů ---------- */

    function fillSelect(select, options) {
      options.forEach(({ value, label }) => {
        const option = el("option", null, label);
        option.value = value;
        select.appendChild(option);
      });
      const values = options.map((o) => o.value);
      return (value) => (values.includes(value) ? value : "");
    }

    let validFarm = (value) => value;
    let validDc = (value) => value;

    function buildOptions() {
      const farmCounts = new Map();
      const dcCounts = new Map();
      servers.forEach((server) => {
        farmCounts.set(server._farm, (farmCounts.get(server._farm) || 0) + 1);
        const dc = server._dc || NO_DC_VALUE;
        dcCounts.set(dc, (dcCounts.get(dc) || 0) + 1);
      });

      // Farmy v pořadí výskytu v datech, DC abecedně a "bez DC" na konec.
      validFarm = fillSelect(
        farmSelect,
        [...farmCounts].map(([farm, count]) => ({ value: farm, label: `${farm} (${count})` }))
      );
      const dcs = [...dcCounts.keys()]
        .filter((dc) => dc !== NO_DC_VALUE)
        .sort((a, b) => a.localeCompare(b, "cs"));
      if (dcCounts.has(NO_DC_VALUE)) dcs.push(NO_DC_VALUE);
      validDc = fillSelect(
        dcSelect,
        dcs.map((dc) => ({
          value: dc,
          label: `${dc === NO_DC_VALUE ? NO_DC_LABEL : dc} (${dcCounts.get(dc)})`,
        }))
      );
    }

    /* ---------- Ovládací prvky ---------- */

    function hasFilters() {
      return state.query.trim() !== "" || state.farm !== "" || state.dc !== "";
    }

    function syncControls() {
      if (input.value !== state.query) input.value = state.query;
      farmSelect.value = state.farm;
      dcSelect.value = state.dc;
      farmField.classList.toggle("is-active", state.farm !== "");
      dcField.classList.toggle("is-active", state.dc !== "");
      clearButton.hidden = state.query === "";
      const anyActive = hasFilters();
      resetButtons.forEach((button) => {
        if (!button.closest("[data-servers-empty]")) button.hidden = !anyActive;
      });
    }

    /* ---------- Filtrování ---------- */

    function matches(server) {
      if (state.farm && server._farm !== state.farm) return false;
      if (state.dc) {
        const dc = server._dc || NO_DC_VALUE;
        if (dc !== state.dc) return false;
      }
      const terms = normalize(state.query).split(/\s+/).filter(Boolean);
      return terms.every((term) => server._haystack.includes(term));
    }

    /* ---------- Render tabulky ---------- */

    function typeTag(server) {
      const tag = el("span", "servers-catalog__type", server.type || EMPTY);
      tag.dataset.type = server._type;
      return tag;
    }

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

    function fieldCell(server, field) {
      const value = str(server[field.key]);
      const td = el("td");
      if (!value) {
        td.textContent = EMPTY;
        td.classList.add("is-empty");
      } else if (field.mono) {
        appendBreakable(td, value);
      } else {
        td.textContent = value;
      }
      if (field.mono) td.classList.add("is-mono");
      return td;
    }

    const COLUMNS = [
      { id: "label", label: "Název" },
      { id: "sname", label: "Server" },
      { id: "type", label: "Typ" },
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
      COLUMNS.forEach(({ label }) => {
        const th = el("th", null, label);
        th.scope = "col";
        headRow.appendChild(th);
      });
      table.appendChild(el("thead")).appendChild(headRow);

      const tbody = el("tbody");
      list.forEach((server) => {
        const row = el("tr");
        row.dataset.type = server._type;

        const name = el("th", "servers-catalog__cell-name", server._title);
        name.scope = "row";
        row.appendChild(name);
        row.appendChild(el("td", "servers-catalog__cell-sname is-mono", str(server.sname) || EMPTY));
        row.appendChild(el("td")).appendChild(typeTag(server));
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
      const visible = servers.filter(matches);
      render(visible);
      syncControls();
      writeUrl();
      emptyState.hidden = visible.length !== 0;

      const total = servers.length;
      if (hasFilters()) {
        status.textContent = `Zobrazeno ${visible.length} z ${total} ${total === 1 ? "serveru" : "serverů"}`;
      } else {
        const farms = new Set(servers.map((server) => server._farm)).size;
        status.textContent =
          `${total} ${plural(total, "server", "servery", "serverů")} · ` +
          `${farms} ${plural(farms, "farma", "farmy", "farem")}`;
      }
    }

    /* ---------- Události ---------- */

    input.addEventListener("input", () => {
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

    farmSelect.addEventListener("change", () => {
      state.farm = farmSelect.value;
      update();
    });

    dcSelect.addEventListener("change", () => {
      state.dc = dcSelect.value;
      update();
    });

    resetButtons.forEach((button) =>
      button.addEventListener("click", () => {
        state.query = "";
        state.farm = "";
        state.dc = "";
        update();
      })
    );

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
      state.farm = validFarm(state.farm);
      state.dc = validDc(state.dc);
      update();
    } catch (error) {
      console.error("servers-catalog: načtení dat selhalo", error);
      status.textContent = "";
      errorState.hidden = false;
      const detail = errorState.querySelector("[data-servers-error-detail]");
      if (detail) detail.textContent = error.message;
    }
  });
})();
