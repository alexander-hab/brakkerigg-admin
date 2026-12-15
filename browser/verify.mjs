import assert from "node:assert/strict"
import { createServer } from "node:http"
import { readFile, writeFile, mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createEnvironment, admin, viewer, post } from "../tests/helpers.mjs"

// Only Identity and email delivery are replaced. All application handlers run
// against PostgreSQL, and the real PDF libraries are served from dev dependencies.
const root = new URL("../", import.meta.url)
const output = new URL("test-results/", root)
await mkdir(output, { recursive: true })
const env = await createEnvironment()
await (await env.load("_unit-availability")).ensureUnitAvailability(env.sql)
await env.db.exec("alter table booking_request_lines add column created_at timestamptz not null default now()")
for (const floor of [1, 2]) {
  for (let room = 1; room <= 22; room++) {
    const code = String(floor * 100 + room)
    if (code !== "101" && code !== "102") await env.sql`insert into units (unit_code) values (${code});`
  }
}
await env.db.exec(`
  update units set is_available = false, unavailability_reason = 'Mangler nøkkel. Ny lås er bestilt.' where unit_code = '102';
  insert into bookings (unit_id, tenant_name, company, checkin_date, checkout_date, status)
  select id, 'Test Leietaker', 'Eksempel AS', current_date - 7, current_date + 7, 'booked' from units where unit_code = '103';
  insert into bookings (unit_id, tenant_name, company, checkin_date, checkout_date, status)
  select id, 'Kommende Leietaker', 'Eksempel AS', current_date + 21, current_date + 35, 'booked' from units where unit_code = '104';
`)
const iso = date => date.toISOString().slice(0, 10)
const checkinDate = new Date()
checkinDate.setUTCHours(12, 0, 0, 0)
checkinDate.setUTCDate(checkinDate.getUTCDate() + (8 - checkinDate.getUTCDay()) % 7 + 14)
const checkoutDate = new Date(checkinDate)
checkoutDate.setUTCDate(checkoutDate.getUTCDate() + 7)
const extendedDate = new Date(checkoutDate)
extendedDate.setUTCDate(extendedDate.getUTCDate() + 7)
const checkin = iso(checkinDate), checkout = iso(checkoutDate), extended = iso(extendedDate)
const failures = []
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost")
    if (url.pathname.startsWith("/.netlify/functions/")) {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const result = await env.call(url.pathname.split("/").at(-1), {
        httpMethod: req.method, body: Buffer.concat(chunks).toString(), queryStringParameters: Object.fromEntries(url.searchParams)
      }, req.headers.authorization === "Bearer qa-admin" ? admin : req.headers.authorization === "Bearer qa-viewer" ? viewer : {})
      if (result.statusCode >= 500) failures.push("API " + req.url + ": " + result.body)
      res.writeHead(result.statusCode, result.headers || {})
      res.end(result.body)
      return
    }
    let name = url.pathname === "/" ? "index.html" : url.pathname.slice(1)
    try { await readFile(new URL(name, root)) } catch {
      if (url.pathname.startsWith("/admin")) name = "admin/index.html"
      else if (url.pathname.startsWith("/login")) name = "login/index.html"
    }
    const file = await readFile(new URL(name, root))
    const type = name.endsWith(".html") ? "text/html" : name.endsWith(".js") ? "application/javascript" : name.endsWith(".css") ? "text/css" : name.endsWith(".pdf") ? "application/pdf" : "image/png"
    res.writeHead(200, { "Content-Type": type })
    res.end(file)
  } catch (err) { res.writeHead(404); res.end(err.message) }
})
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
const base = "http://127.0.0.1:" + server.address().port
const identity = `(() => {
  const callbacks = {};
  const role = () => sessionStorage.getItem('qa-role') || window.QA_ROLE || 'admin';
  const user = () => role() === 'anonymous' ? null : {email: role() === 'admin' ? 'admin@example.test' : 'bruker@example.test', app_metadata:{roles:role()==='admin'?['admin']:[]},jwt:async()=>'qa-'+role()};
  window.netlifyIdentity = {on:(event,cb)=>{callbacks[event]=cb},init:()=>callbacks.init?.(user()),currentUser:user,open:()=>{sessionStorage.setItem('qa-role','admin');callbacks.login?.(user())},logout:()=>{sessionStorage.setItem('qa-role','anonymous');callbacks.logout?.()}};
})()`
let browser
try {
  const executablePath = process.env.HAB_BROWSER_EXECUTABLE || undefined
  browser = await chromium.launch({ headless: true, executablePath, downloadsPath: fileURLToPath(output) })
  async function context(role = "admin", options = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, colorScheme: "light", ...options })
    await context.addInitScript(role => { window.QA_ROLE = role }, role)
    await context.route("https://identity.netlify.com/v1/netlify-identity-widget.js", route => route.fulfill({ contentType: "application/javascript", body: identity }))
    await context.route("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js", route => route.fulfill({ contentType: "application/javascript", path: fileURLToPath(new URL("node_modules/html2canvas/dist/html2canvas.min.js", root)) }))
    await context.route("https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js", route => route.fulfill({ contentType: "application/javascript", path: fileURLToPath(new URL("node_modules/jspdf/dist/jspdf.umd.min.js", root)) }))
    context.on("page", page => {
      page.on("pageerror", err => failures.push(err.message))
      page.on("dialog", dialog => dialog.accept())
    })
    return context
  }
  async function goto(page, route) {
    await page.goto(base + (route === "home" ? "/admin/" : "/admin/" + route + "/"))
    await page.waitForFunction(() => document.querySelectorAll("#mapLayer .unitBox").length === 44)
  }
  async function navigate(page, route) {
    if (route === "home") await page.locator(".brand").click()
    else { await page.locator(".brand").click(); await page.locator("#homeLinks [data-route='" + route + "']").click() }
    await page.waitForURL(base + (route === "home" ? "/admin/" : "/admin/" + route + "/"))
  }
  async function screenshot(page, name) { await page.screenshot({ path: fileURLToPath(new URL(name + ".png", output)), fullPage: true, animations: "disabled" }) }
  const adminContext = await context()
  const page = await adminContext.newPage()
  await goto(page, "home")
  assert.equal(await page.locator("#homeLinks a").count(), 7)
  assert.equal(await page.locator("#statTotal").innerText(), "44")
  assert.equal(await page.locator(".route-panel:visible").count(), 1)
  await screenshot(page, "home-light")
  await page.locator("#themeToggle").click()
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark")
  await page.reload()
  await page.waitForFunction(() => document.querySelectorAll("#mapLayer .unitBox").length === 44)
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark")
  await screenshot(page, "home-dark")
  for (const route of ["kart", "oversikt", "booking", "foresporsler", "vask", "tilgjengelighet", "rapporter"]) {
    await navigate(page, route)
    assert.equal(await page.locator(".route-panel:visible").count(), 1, "one panel on " + route)
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark")
    await page.reload()
    await page.waitForFunction(() => document.querySelectorAll("#mapLayer .unitBox").length === 44)
    assert.equal(await page.locator(".route-panel:visible").getAttribute("data-route-panel"), route, "deep link " + route)
    if (["booking", "oversikt", "rapporter"].includes(route)) {
      await page.screenshot({ path: fileURLToPath(new URL(route + "-dark.png", output)), fullPage: route !== "oversikt", animations: "disabled" })
    }
  }
  await navigate(page, "kart")
  assert.equal(await page.locator("#mapLayer .unitBox").count(), 44)
  assert.match(await page.locator("#mapLayer button[title^='Enhet 102']").getAttribute("class"), /unitBlue/)
  assert.match(await page.locator("#mapLayer button[title^='Enhet 103']").getAttribute("class"), /unitRed/)
  await screenshot(page, "map-dark")
  const roomDialog = page.waitForEvent("dialog")
  await page.getByRole("button", { name: "Rom 102: Utilgjengelig", exact: true }).focus()
  await page.keyboard.press("Enter")
  assert.match((await roomDialog).message(), /Mangler nøkkel/)
  await page.locator("#themeToggle").click()
  await screenshot(page, "map-light")
  await page.goBack()
  await page.goForward()
  assert.equal(await page.locator(".route-panel:visible").getAttribute("data-route-panel"), "kart")

  // An admin can create, edit, extend and cancel the same booking as before.
  await navigate(page, "booking")
  await page.locator("#checkinDate").fill(checkin)
  await page.locator("#checkoutDate").fill(checkout)
  await page.locator("#unitId").selectOption({ label: "106" })
  await page.locator("#tenantName").fill("Test av booking")
  await page.locator("#company").fill("Kontroll AS")
  await page.locator("#tenantEmail").fill("leietaker@example.test")
  await navigate(page, "home")
  await navigate(page, "booking")
  assert.equal(await page.locator("#tenantName").inputValue(), "Test av booking", "draft survives navigation")
  let response = page.waitForResponse(r => r.url().endsWith("/create-booking"))
  await page.getByRole("button", { name: "Opprett booking", exact: true }).click()
  assert.equal((await response).status(), 200)
  await navigate(page, "oversikt")
  const bookingRow = page.locator("#tbody tr").filter({ has: page.getByText("106", { exact: true }) })
  await bookingRow.getByRole("button", { name: "Rediger", exact: true }).click()
  await page.waitForFunction(() => document.activeElement?.id === "editBookingSelect")
  await page.locator("#bookingEditConfirmBtn").focus()
  await page.keyboard.press("Tab")
  assert.equal(await page.evaluate(() => document.activeElement.id), "editBookingSelect", "keyboard focus stays inside booking dialog")
  await page.locator("#editCompany").fill("Oppdatert firma")
  await page.locator("#editCheckoutDate").fill(extended)
  response = page.waitForResponse(r => r.url().endsWith("/update-booking"))
  await page.getByRole("button", { name: "Bekreft", exact: true }).click()
  assert.equal((await response).status(), 200)
  await page.waitForFunction(() => !document.getElementById("bookingEditModal").classList.contains("open"))
  response = page.waitForResponse(r => r.url().endsWith("/delete-booking"))
  await bookingRow.getByRole("button", { name: "Slett", exact: true }).click()
  assert.equal((await response).status(), 200)

  // Ordinary users retain requests and contracts, but cannot access admin views.
  const viewerContext = await context("viewer")
  const userPage = await viewerContext.newPage()
  await goto(userPage, "home")
  assert.equal(await userPage.locator("#homeLinks a").count(), 3)
  await navigate(userPage, "kart")
  assert.match(await userPage.locator("#mapLayer button[title^='Enhet 102']").getAttribute("class"), /unitRed/)
  assert.equal(await userPage.locator("#unavailableMapLegend").isVisible(), false)
  for (const forbidden of ["tilgjengelighet", "vask", "foresporsler", "rapporter"]) {
    await goto(userPage, forbidden)
    assert.equal(new URL(userPage.url()).pathname, "/admin/")
    assert.equal(await userPage.locator("#availabilityCard").isVisible(), false)
  }
  await navigate(userPage, "booking")
  let download = userPage.waitForEvent("download")
  await userPage.getByRole("link", { name: "Kontrakt norsk", exact: true }).click()
  assert.match((await download).suggestedFilename(), /kontrakt-norsk\.pdf/)
  await userPage.locator("#addReqLineBtn").click()
  await screenshot(userPage, "booking-viewer-light")
  for (const [i, code] of ["107", "108"].entries()) {
    const row = userPage.locator("#reqLinesTbody tr").nth(i)
    await row.locator("input[type=date]").nth(0).fill(checkin)
    await row.locator("input[type=date]").nth(1).fill(checkout)
    assert.equal(await row.locator("select option").filter({ hasText: /^102$/ }).count(), 0)
    await row.locator("select").selectOption({ label: code })
    await row.locator("input:not([type=date])").nth(0).fill("Forespørsel AS")
    await row.locator("input:not([type=date])").nth(1).fill("Testperson " + code)
  }
  response = userPage.waitForResponse(r => r.url().endsWith("/create-booking-request"))
  await userPage.getByRole("button", { name: "Send forespørsel", exact: true }).click()
  assert.equal((await response).status(), 200)
  await navigate(page, "foresporsler")
  await page.locator("#refreshBtn").click()
  await page.getByRole("button", { name: "Godkjenn", exact: true }).first().waitFor()
  response = page.waitForResponse(r => r.url().endsWith("/decide-booking-request-line"))
  await page.getByRole("button", { name: "Godkjenn", exact: true }).first().click()
  assert.equal((await response).status(), 200)
  response = page.waitForResponse(r => r.url().endsWith("/decide-booking-request-line"))
  await page.getByRole("button", { name: "Avslå", exact: true }).first().click()
  assert.equal((await response).status(), 200)

  await navigate(page, "tilgjengelighet")
  const reason = "Venter på ny nøkkel. Rommet åpnes når den er på plass."
  await page.locator("#availabilityUnit").selectOption({ label: "Rom 109" })
  await page.locator("#availabilityReason").fill(reason)
  await page.locator("#availabilityBtn").click()
  await page.locator("#availabilityMessage").filter({ hasText: "Rom 109 er gjort utilgjengelig" }).waitFor()
  const blockedRow = page.locator(".blockedRoom").filter({ hasText: "Rom 109" })
  assert.equal(await blockedRow.locator(".blockedRoomReason").innerText(), reason)
  await blockedRow.getByRole("button", { name: "Rediger kommentar" }).click()
  await page.locator("#availabilityReason").fill("Ny nøkkel er bestilt.")
  await page.locator("#saveAvailabilityReasonBtn").click()
  await page.locator("#availabilityMessage").filter({ hasText: "Kommentaren for rom 109 er lagret" }).waitFor()
  await screenshot(page, "availability-light")
  await blockedRow.getByRole("button", { name: "Gjør tilgjengelig", exact: true }).click()
  await page.locator("#availabilityMessage").filter({ hasText: "Rom 109 er tilgjengelig" }).waitFor()
  assert.equal(await blockedRow.count(), 0)

  // Real PDF downloads, including the redesigned map rendered from dark mode.
  // Some Windows AppContainer hosts disallow native download file I/O. In that
  // explicitly selected mode, read the real jsPDF bytes while still invoking save.
  const capturePdfs = process.env.HAB_CAPTURE_PDFS === "1"
  if (capturePdfs) await page.evaluate(() => {
    const Original = window.jspdf.jsPDF
    window.QA_PDFS = []
    window.jspdf.jsPDF = function (...args) {
      const doc = new Original(...args)
      const save = doc.save
      doc.save = function (filename, options) {
        window.QA_PDFS.push({ filename, data: doc.output("datauristring").split(",")[1] })
        return save.call(doc, filename, options)
      }
      return doc
    }
  })
  async function savePdf(download, name) {
    if (!capturePdfs) return download.saveAs(fileURLToPath(new URL(name, output)))
    const data = await page.evaluate(filename => window.QA_PDFS.find(pdf => pdf.filename === filename).data, download.suggestedFilename())
    await writeFile(new URL(name, output), Buffer.from(data, "base64"))
  }
  await page.locator("#themeToggle").click()
  await navigate(page, "vask")
  assert.ok(await page.locator("#washTbody tr").count() >= 22)
  await screenshot(page, "wash-dark")
  const canvasImage = await page.evaluate(async () => {
    const canvas = await html2canvas(document.getElementById("washMapWrap"), { scale: 1, backgroundColor: "#fff", onclone: doc => window.HabUi.preparePrintClone(doc) })
    const pixel = Array.from(canvas.getContext("2d").getImageData(Math.round(canvas.width * 60 / 1120), Math.round(canvas.height * 200 / 620), 1, 1).data)
    return { data: canvas.toDataURL("image/png").split(",")[1], pixel }
  })
  assert.ok(canvasImage.pixel[0] >= 200, "PDF map stays light when the app is dark")
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark")
  await writeFile(new URL("wash-pdf-map.png", output), Buffer.from(canvasImage.data, "base64"))
  download = page.waitForEvent("download")
  await page.locator("#printWashBtn").click()
  const washPdf = await download
  assert.equal(washPdf.suggestedFilename(), "vaskeplan.pdf")
  await savePdf(washPdf, "vaskeplan.pdf")
  assert.ok((await readFile(new URL("vaskeplan.pdf", output))).length > 20000)
  await navigate(page, "rapporter")
  await page.locator("#reportStart").fill(checkin)
  await page.locator("#reportEnd").fill(extended)
  download = page.waitForEvent("download")
  await page.locator("#reportBtn").click()
  const reportPdf = await download
  assert.match(reportPdf.suggestedFilename(), /^bookingrapport-/)
  await savePdf(reportPdf, "bookingrapport.pdf")
  assert.ok((await readFile(new URL("bookingrapport.pdf", output))).toString("latin1").includes("Bookingrapport"))

  // Each page must fit a narrow phone without overflowing the entire document.
  await page.setViewportSize({ width: 390, height: 844 })
  for (const route of ["home", "kart", "oversikt", "booking", "foresporsler", "vask", "tilgjengelighet", "rapporter"]) {
    await navigate(page, route)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "mobile width on " + route)
  }
  await navigate(page, "home")
  await screenshot(page, "home-mobile-dark")
  await page.locator("#themeToggle").click()
  await screenshot(page, "home-mobile-light")
  await navigate(page, "kart")
  await screenshot(page, "map-mobile-light")
  await page.locator("#logoutBtn").click()
  await page.waitForURL(base + "/login/")
  await page.getByText("Ikke innlogget", { exact: true }).waitFor()
  await screenshot(page, "login-mobile-light")
  await page.locator("#themeToggle").click()
  await screenshot(page, "login-mobile-dark")
  await page.locator("#loginBtn").click()
  await page.waitForURL(base + "/admin/")
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark")
  const noStorageContext = await context("viewer", { colorScheme: "dark" })
  await noStorageContext.addInitScript(() => Object.defineProperty(window, "localStorage", { value: { getItem() { throw Error("Storage unavailable") }, setItem() { throw Error("Storage unavailable") } } }))
  const noStorage = await noStorageContext.newPage()
  await goto(noStorage, "home")
  assert.equal(await noStorage.locator("html").getAttribute("data-theme"), "dark")
  await noStorage.locator("#themeToggle").click()
  assert.equal(await noStorage.locator("html").getAttribute("data-theme"), "light")
  assert.ok(env.emails.length >= 3, "existing email hooks still invoked")
  assert.deepEqual(failures, [])
  console.log("Browser verification passed: 8 routes, roles, deep links, history, both themes, mobile, booking create/edit/extend/cancel, requests approve/reject, room blocking/comments/reopening, contracts, PDF exports and login/logout integration.")
} catch (err) {
  console.error("Application errors:", failures)
  let index = 0
  for (const context of browser?.contexts() || []) {
    for (const page of context.pages()) {
      console.error("Page at failure:", page.url())
      try { await page.screenshot({ path: fileURLToPath(new URL("failure-" + index++ + ".png", output)), fullPage: true, timeout: 5000 }) } catch {}
    }
  }
  throw err
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
  await env.db.close()
}
