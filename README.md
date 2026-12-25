# Binder Scanner

> **Binder Scanner has been replaced by [Mega Scanner](https://github.com/MetroidJohn/mega-scanner-9000).** Its page leads there, except on phones whose cards have not come over yet: open the new app, and it asks.

What is still here:

- The old app, at https://metroidjohn.github.io/mtg-binder-scanner/. On a phone that has cards in it, it goes on working until they have been brought over. Everyone else is led to the new app.
- Two pages of cards for friends: [collection](https://metroidjohn.github.io/mtg-binder-scanner/collection/) and [mega-collection](https://metroidjohn.github.io/mtg-binder-scanner/mega-collection/). Their links only work as long as this repository exists. A new page for mega-collection goes there with `node tools/publish-page.mjs FILE`.

The card library, the prices and the lists of the shops, and the Actions that keep them fresh, have moved to the new repository. The old app keeps its cards on the phone, in the browser's database `binder` (`js/store.js`), which the new app only reads.
