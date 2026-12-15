(() => {
  const key = "hab-theme"
  const preference = window.matchMedia("(prefers-color-scheme: dark)")
  let saved = null
  try { saved = localStorage.getItem(key) } catch {}
  function apply(theme) {
    document.documentElement.dataset.theme = theme
    const button = document.getElementById("themeToggle")
    if (!button) return
    const dark = theme === "dark"
    button.setAttribute("aria-pressed", String(dark))
    button.setAttribute("aria-label", dark ? "Bytt til lys visning" : "Bytt til mørk visning")
    button.title = dark ? "Bytt til lys visning" : "Bytt til mørk visning"
    button.querySelector("span").textContent = dark ? "Lys visning" : "Mørk visning"
  }
  apply(saved === "light" || saved === "dark" ? saved : (preference.matches ? "dark" : "light"))
  document.addEventListener("DOMContentLoaded", () => {
    apply(document.documentElement.dataset.theme)
    document.getElementById("themeToggle")?.addEventListener("click", () => {
      saved = document.documentElement.dataset.theme === "dark" ? "light" : "dark"
      apply(saved)
      try { localStorage.setItem(key, saved) } catch {}
    })
  })
  preference.addEventListener("change", event => {
    if (saved !== "light" && saved !== "dark") apply(event.matches ? "dark" : "light")
  })
})()
