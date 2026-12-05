/** Settings pages (issue #140, reorganised). `#/settings` is the personal page behind the top-bar person icon:
 *  the optional ORCID account and card, alerts, "At CHI'27", interests, then a link to App settings (Privacy is a tab of About).
 *  `#/settings/app` holds the device settings (voice, appearance, search, programme, clock); none needs a login. */
export function settingsPageHtml({ personal, alerts = '' }) {
  return `<div class="settings-page">
  <div class="settings-group" id="personal-settings">
    ${personal}
    ${alerts}
  </div>
  <section class="settings-system">
    <nav class="settings-links" aria-label="App settings">
    <a class="settings-link" href="#/settings/app"><span><b>App settings</b><span class="small muted">Appearance, accessibility, voice &amp; audio</span></span><span class="settings-link-chev" aria-hidden="true">›</span></a>
    </nav>
  </section>
</div>`;
}

export function appSettingsPageHtml({ system }) {
  return `<div class="settings-page">
  <a class="settings-back" href="#/settings"><span aria-hidden="true">‹</span> Settings</a>
  <header class="settings-head"><h1>App settings</h1></header>
  <div class="settings-group" id="system-settings">
    ${system}
  </div>
</div>`;
}
