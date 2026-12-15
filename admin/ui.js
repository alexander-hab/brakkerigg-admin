(() => {
  const paths = {
    map: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
    list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01"/>',
    booking: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-9 4v4m-2-2h4"/>',
    requests: '<path d="M4 4h16v12H9l-5 4V4Z"/><path d="m9 10 2 2 4-4"/>',
    wash: '<path d="M5 3h14v18H5zM5 7h14"/><circle cx="12" cy="14" r="4"/><path d="M8 5h1"/>',
    availability: '<path d="M5 21V3h14v18M9 21h14M2 21h3M14 12h.01"/>',
    report: '<path d="M5 3h10l4 4v14H5zM14 3v5h5M9 17v-3m3 3v-6m3 6v-4"/>'
  }
  const routes = [
    { id: "home", path: "/admin/", title: "Forside", description: "Oversikt og snarveier til den daglige driften." },
    { id: "kart", path: "/admin/kart/", title: "Romkart", description: "Se rommenes status og åpne rominformasjon direkte i plantegningen.", icon: "map" },
    { id: "oversikt", path: "/admin/oversikt/", title: "Romoversikt", description: "Se aktive leieforhold, kommende bookinger og leieperioder.", icon: "list" },
    { id: "booking", path: "/admin/booking/", title: "Ny booking", viewerTitle: "Bestill rom", description: "Registrer et leieforhold med rom, periode og kontaktinformasjon.", viewerDescription: "Velg periode og send en bookingforespørsel til administrator.", icon: "booking" },
    { id: "foresporsler", path: "/admin/foresporsler/", title: "Bookingforespørsler", description: "Behandle innkomne forespørsler og godkjenn eller avslå rom.", icon: "requests", admin: true },
    { id: "vask", path: "/admin/vask/", title: "Vaskeplan", description: "Se planlagt renhold og utflyttinger. Last ned planen som PDF.", icon: "wash", admin: true },
    { id: "tilgjengelighet", path: "/admin/tilgjengelighet/", title: "Romtilgjengelighet", description: "Sperr rom for utleie, legg til årsak og åpne rom når de er klare.", icon: "availability", admin: true },
    { id: "rapporter", path: "/admin/rapporter/", title: "Bookingrapporter", description: "Velg en periode og last ned en samlet bookingrapport som PDF.", icon: "report", admin: true }
  ]
  let isAdmin = false
  let roleReady = false
  let dataReady = false
  let rows = []
  let pending = 0
  const titleFor = route => !isAdmin && route.viewerTitle ? route.viewerTitle : route.title
  const descriptionFor = route => !isAdmin && route.viewerDescription ? route.viewerDescription : route.description
  const panels = { mapCard: "kart", overviewCard: "oversikt", bookingCard: "booking", requestCard: "booking", adminRequestsCard: "foresporsler", washCard: "vask", availabilityCard: "tilgjengelighet" }
  const report = document.querySelector(".reportBox")
  const reportCard = document.createElement("section")
  reportCard.className = "card adminOnlyBlock"
  reportCard.id = "reportCard"
  reportCard.appendChild(report)
  document.querySelector(".grid").appendChild(reportCard)
  panels.reportCard = "rapporter"
  for (const [id, route] of Object.entries(panels)) {
    const panel = document.getElementById(id)
    panel.classList.add("route-panel")
    panel.dataset.routePanel = route
    panel.hidden = true
  }
  const home = document.createElement("section")
  home.className = "home-panel route-panel"
  home.id = "homePanel"
  home.dataset.routePanel = "home"
  home.innerHTML = '<div class="stats" aria-label="Romstatus"><div class="stat"><strong class="stat-value" id="statTotal">—</strong><span class="stat-label">Rom totalt</span></div><div class="stat"><strong class="stat-value" id="statAvailable">—</strong><span class="stat-label">Ledige nå</span></div><div class="stat"><strong class="stat-value" id="statOccupied">—</strong><span class="stat-label">Utleid nå</span></div><div class="stat"><strong class="stat-value" id="statOther">—</strong><span class="stat-label" id="statOtherLabel">Kommende bookinger</span></div></div><h2 class="home-section-title">Velg en funksjon</h2><nav class="home-links" id="homeLinks" aria-label="Funksjoner"></nav><p class="home-note">Rom med en kommende booking kan være ledige i en annen periode. Tilgjengeligheten kontrolleres når du velger datoer.</p>'
  document.querySelector(".grid").prepend(home)

  function renderHome() {
    const links = document.getElementById("homeLinks")
    links.replaceChildren()
    for (const route of routes.filter(route => route.id !== "home" && (!route.admin || isAdmin))) {
      const link = document.createElement("a")
      link.className = "route-tile"
      link.href = route.path
      link.dataset.route = route.id
      link.innerHTML = '<span class="tile-icon" aria-hidden="true"><svg viewBox="0 0 24 24">' + paths[route.icon] + '</svg></span><span class="tile-copy"><span class="tile-title"></span><span class="tile-description"></span></span><span class="tile-arrow" aria-hidden="true">›</span>'
      link.querySelector(".tile-title").textContent = titleFor(route) + (route.id === "foresporsler" && pending ? " (" + pending + ")" : "")
      link.querySelector(".tile-description").textContent = descriptionFor(route)
      links.appendChild(link)
    }
    renderStats()
  }
  function upcoming(row) {
    if (Array.isArray(row.upcoming_bookings)) return row.upcoming_bookings
    try { const list = JSON.parse(row.upcoming_bookings || "[]"); return Array.isArray(list) ? list : [] } catch { return [] }
  }
  function renderStats() {
    const blocked = rows.filter(row => row.is_available === false).length
    const occupied = rows.filter(row => row.current_booking_id || (!isAdmin && row.is_available === false)).length
    const available = rows.filter(row => !row.current_booking_id && row.is_available !== false).length
    document.getElementById("statTotal").textContent = dataReady ? rows.length : "—"
    document.getElementById("statAvailable").textContent = dataReady ? available : "—"
    document.getElementById("statOccupied").textContent = dataReady ? occupied : "—"
    document.getElementById("statOther").textContent = dataReady ? (isAdmin ? blocked : rows.reduce((sum, row) => sum + upcoming(row).length, 0)) : "—"
    document.getElementById("statOtherLabel").textContent = isAdmin ? "Sperret for utleie" : "Kommende bookinger"
  }
  function currentRoute() {
    const pathname = location.pathname.replace(/\/+$/, "")
    return routes.find(route => route.path.replace(/\/+$/, "") === pathname) || routes[0]
  }
  function renderRoute(focus = false) {
    let route = currentRoute()
    if (roleReady && route.admin && !isAdmin) {
      route = routes[0]
      history.replaceState({}, "", route.path)
    }
    for (const panel of document.querySelectorAll("[data-route-panel]")) {
      const id = panel.id
      const allowed = id === "bookingCard" ? isAdmin : id === "requestCard" ? !isAdmin : !(routes.find(r => r.id === panel.dataset.routePanel)?.admin) || isAdmin
      panel.hidden = panel.dataset.routePanel !== route.id || !allowed
    }
    document.getElementById("breadcrumb").hidden = route.id === "home"
    document.getElementById("breadcrumbCurrent").textContent = titleFor(route)
    document.getElementById("pageTitle").textContent = route.id === "home" ? "Brakkerigg Damåsen" : titleFor(route)
    document.getElementById("pageDescription").textContent = route.id === "home" ? "Rom, leieforhold og daglig drift — samlet på ett sted." : descriptionFor(route)
    document.getElementById("pageEyebrow").textContent = route.id === "home" ? (isAdmin ? "Administrasjon" : "Rom og utleie") : "Brakkerigg Damåsen"
    document.title = (route.id === "home" ? "Forside" : titleFor(route)) + " | HAB Brakkerigg"
    document.querySelectorAll("[data-route]").forEach(link => {
      if (link.dataset.route === route.id) link.setAttribute("aria-current", "page")
      else link.removeAttribute("aria-current")
    })
    if (focus) {
      document.getElementById("pageTitle").focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }
  }
  document.addEventListener("click", event => {
    const link = event.target.closest("a[data-route]")
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (location.pathname !== link.pathname) history.pushState({}, "", link.pathname)
    renderRoute(true)
  })
  window.addEventListener("popstate", () => renderRoute())

  const modal = document.getElementById("bookingEditModal")
  let modalWasOpen = false
  let restoreFocus = null
  const modalControls = () => [...modal.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)")].filter(el => el.getClientRects().length)
  new MutationObserver(() => {
    const open = modal.classList.contains("open")
    if (open && !modalWasOpen) {
      restoreFocus = document.activeElement
      modalControls()[0]?.focus()
    } else if (!open && modalWasOpen && restoreFocus?.isConnected) restoreFocus.focus()
    modalWasOpen = open
  }).observe(modal, { attributes: true, attributeFilter: ["class"] })
  modal.addEventListener("keydown", event => {
    if (event.key !== "Tab") return
    const controls = modalControls()
    const first = controls[0], last = controls[controls.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  })

  const roomRects = {}
  let drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 620" role="img" aria-label="Skjematisk plantegning med to etasjer og rommenes nummer">'
  for (const [floor, y] of [[2, 84], [1, 378]]) {
    const titleY = y - 34
    drawing += `<text x="48" y="${titleY}" class="map-floor-title">${floor}. etasje</text><line x1="175" y1="${titleY - 6}" x2="1070" y2="${titleY - 6}" class="map-rule"/><rect x="266" y="${y + 78}" width="804" height="30" rx="3" class="map-corridor"/>`
    const commonY = y + 82
    const labels = floor === 2 ? ["Kjøkken", "TV-stue"] : ["Vaskerom", "Garderobe"]
    labels.forEach((label, i) => {
      const x = 48 + i * 110
      drawing += `<rect x="${x}" y="${commonY}" width="110" height="104" rx="3" class="map-common"/><text x="${x + 55}" y="${commonY + 57}" text-anchor="middle" class="map-common-label">${label}</text>`
    })
    for (let col = 0; col < 11; col++) {
      for (let row = 0; row < 2; row++) {
        const code = floor * 100 + col * 2 + row + 1
        const x = 300 + col * 70
        const roomY = y + row * 114
        roomRects[code] = { left: x / 1120 * 100, top: roomY / 620 * 100, width: 64 / 1120 * 100, height: 72 / 620 * 100 }
        drawing += `<rect x="${x}" y="${roomY}" width="64" height="72" rx="4" class="map-room-base"/><text x="${x + 32}" y="${roomY + 41}" text-anchor="middle" class="map-room-label">${code}</text>`
      }
    }
  }
  drawing += '</svg>'
  document.querySelectorAll("[data-floorplan]").forEach(el => { el.innerHTML = drawing })
  window.HabUi = {
    roomRects,
    preparePrintClone(doc) {
      doc.documentElement.dataset.theme = "light"
      // html2canvas copies computed SVG styles before calling onclone. Recompute
      // those colors in the light theme so they survive SVG image serialization.
      for (const svg of doc.querySelectorAll("[data-floorplan] svg")) {
        const nodes = [svg, ...svg.querySelectorAll("*")]
        nodes.forEach(node => node.removeAttribute("style"))
        const properties = ["fill", "stroke", "stroke-width", "font-family", "font-size", "font-weight", "text-anchor"]
        const styles = nodes.map(node => {
          const computed = doc.defaultView.getComputedStyle(node)
          return properties.map(property => [property, computed.getPropertyValue(property)])
        })
        nodes.forEach((node, index) => styles[index].forEach(([property, value]) => node.style.setProperty(property, value)))
      }
    },
    setRole(value) {
      isAdmin = Boolean(value)
      roleReady = true
      document.body.classList.toggle("is-admin", isAdmin)
      if (!isAdmin) document.getElementById("reqBadge").style.display = "none"
      renderHome()
      renderRoute()
    },
    setData(value) { rows = value; dataReady = true; renderStats() },
    setPendingCount(value) { pending = value; renderHome() }
  }
  renderHome()
  renderRoute()
})()
