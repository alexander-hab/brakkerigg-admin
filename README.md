# Brakkerigg

Netlify-nettside med innlogging, booking og romoversikt.

## Forside, navigasjon og visning

Etter innlogging åpnes en forside med romstatus og snarveier til funksjonene.
Hver funksjon har sin egen adresse, som kan bokmerkes eller åpnes direkte:

- `/admin/kart/` – romkart og rominformasjon.
- `/admin/oversikt/` – aktive og kommende leieforhold.
- `/admin/booking/` – registrering for admin og bookingforespørsler for andre brukere.
- `/admin/foresporsler/` – behandling av forespørsler (admin).
- `/admin/vask/` – vaskeplan og PDF (admin).
- `/admin/tilgjengelighet/` – sperring av rom og kommentarer (admin).
- `/admin/rapporter/` – bookingrapporter som PDF (admin).

Bruk **Forside** eller HAB-logoen for å gå tilbake. Nettleserens tilbake- og
fremoverknapper fungerer også. Skjemaer beholdes ved navigasjon inne i løsningen.
Netlifys eksisterende `/admin/*`-regel håndterer direktelenkene.

Knappen øverst til høyre bytter mellom lys og mørk visning. Valget huskes på
enheten og brukes også på innloggingssiden. Før et valg er gjort, følger siden
operativsystemets innstilling. Temaet fungerer også om nettleseren blokkerer
lokal lagring. PDF-eksporten av vaskeplanen bruker lys visning for lesbarhet.

Kartet er en skjematisk plantegning med samme romrekkefølge, etasjer og
fellesarealer. Rommene kan åpnes med mus eller tastatur. På små skjermer kan
kartet og de brede tabellene rulles sidelengs innenfor sitt eget område.

## Sperre og åpne rom

Som admin finner du **Romtilgjengelighet** fra forsiden.
Velg rommet og trykk **Gjør utilgjengelig** når det ikke er klart for utleie.
Du kan legge inn en kommentar om årsaken (maksimalt 1000 tegn). Under skjemaet
vises sperrede rom i romnummerrekkefølge, med årsaken ved siden av. Rom uten
kommentar vises med **Ingen årsak oppgitt**. Bruk **Rediger kommentar** og
**Lagre kommentar** for å oppdatere årsaken mens rommet fortsatt er sperret.
Velg samme rom og trykk **Gjør tilgjengelig** når det er klart igjen.
Rommet kan også åpnes direkte fra listen. Den gamle kommentaren fjernes når
rommet åpnes igjen.

Sperrede rom vises røde og som **Utleid** for vanlige brukere. De fjernes fra
romvalget og kan ikke bookes eller forespørres. Admin ser **Utilgjengelig** og
blå farge på kartet, med egen fargeforklaring. Kommentarene sendes bare til admin
og vises også ved klikk på rommet i admin sitt kart.
Sperren gjelder alle datoer frem til admin åpner rommet igjen. Faktiske bookinger
beholdes; å åpne et rom opphever ikke en eksisterende booking.
Tidligere forespørsler kan avslås mens rommet er sperret, og kan godkjennes etter
at det er åpnet igjen. Eksisterende bookinger kan korrigeres eller forkortes,
men ikke forlenges mens rommet er sperret.

## Database og publisering

Etter utrulling initialiserer den første rom- eller bookingforespørselen
`units.is_available` (standardverdi `true`), `units.unavailability_reason`
(standardverdi tom tekst) og databasetriggere som håndhever
bookingsperren. Initialiseringen er automatisk og kan kjøres flere ganger.
Databasetilkoblingen må kunne endre de eksisterende tabellene og opprette
PL/pgSQL-funksjoner og triggere. Bruk den samme Netlify/Neon-tilkoblingen som før.

Adminrettigheter leses fra de tildelte rollene i `app_metadata.roles` eller
`app_metadata.authorization.roles`. Selvredigerbare brukerfelt gir ikke
adminrettigheter.

## Tester

Med Node.js 22 eller nyere:

```sh
npm ci
npm test
```

Testene kjører Netlify-funksjonene mot en lokal PostgreSQL-testdatabase via
PGlite. De trenger ingen produksjonsdatabase, innlogging eller e-postnøkler.
De dekker tilgangskontroll, sperring/gjenåpning, bookinger, forespørsler,
godkjenning og et rom som blir sperret etter at tilgjengeligheten ble sjekket.

Kjør også nettleserkontrollen etter endringer i brukergrensesnittet:

```sh
npx playwright install chromium
npm run test:ui
```

Den kjører applikasjonen mot PostgreSQL med syntetiske data. Identity og ekstern
e-postlevering erstattes i testmiljøet; applikasjonens faktiske API-funksjoner
og PDF-biblioteker brukes. Kontrollen dekker navigasjon og direktelenker,
admin/bruker, begge temaer, mobilbredde, oppretting/redigering/forlengelse/sletting,
bookingforespørsler og godkjenning/avslag, romsperrer og kommentarer, kontrakter,
PDF-eksport og inn-/utloggingsflyten. Skjermbilder og PDF-er lagres i
`test-results/`, som ikke legges i Git. Testene kjøres også av GitHub Actions.
