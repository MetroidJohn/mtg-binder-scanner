# Binder Scanner

> **Binder Scanner has been replaced by [Mega Scanner 9000](https://github.com/MetroidJohn/mega-scanner-9000).** Its page leads there, except on phones whose cards have not come over yet: open the new app, and it asks.

Catalogue a Magic: The Gathering binder with your phone, a whole page at a time. Pick a set, photograph each page (3x3, or 4 across by 3 down), and the app works out which card is in every pocket and which are missing.

## Using it

1. Choose the set. Its card list and picture fingerprints are downloaded from Scryfall once, then kept on the phone.
2. Choose your page shape, fit every pocket in the frame and tap the round button. You can turn the page while it reads the last one. "From photos" takes existing pictures, several at once.
3. Green pockets are saved. Orange ones need a tap to confirm. Tap any pocket to change it, add copies or mark a foil.
4. Tap a missing pocket to see the card that belongs there and open it at TCGplayer or Face to Face Games. The app never buys anything itself.
5. The Cards tab lists what you have and what is missing. "Spreadsheet" saves everything you own as a file for Google Sheets or Excel: the value of the whole collection at the top, then a line per set that drops down the cards you own from it, with how many and what they are worth. "CSV" is for importing into other sites. "Show friends" makes one web page of the collection, with your own photo of each card in it, next to the official picture, and a list of the cards you are missing, to send to friends. Nothing is uploaded: only the people you send it to have it. Shadows and glare are evened out by comparing each photo with the card's print (`js/light.js`). Switch it to "All my sets" to search everything you own; each result shows its set, page and pocket.
6. Tap a card you own in the Cards tab to see your own copy, cut out of the photo of its page, next to the official picture. This works for as long as the page stays in the Scan tab's list.

7. "Backup" in the Cards tab saves everything in one file: cards, counts, and pages with their photos. Send it to Google Drive or keep it anywhere off the phone. "Load a backup" brings it all back, on the same phone or a new one, and can also add what is missing to a phone that already has cards. "Erase, to test my backup" empties the app like a new phone, so that you can load the backup and see whether everything comes back; the real cards are set aside meanwhile and compared with it. The file is a small web page with a zip archive behind it (`js/backup.js`).

The binder must be in Scryfall's order for that set, with a gap for each missing card.

Hold the phone flat above the page. Tilt slightly if there is glare, and watch for your own shadow.

## Box Search

Finds the cheapest sealed booster box, bundle or Commander deck of a set, delivered to Ontario, from Canadian shops:

- Read live when the tab is opened, then kept for two hours: L'Atelier TCG, Rémi Card Trader, Zone 151, Taps Games, Top Shelf, A & C Games, La Pioche, Le Coin du Jeu, House of Cards, La Boîte Mystère and Face to Face Games. These publish their product lists for other pages to read, and their terms do not forbid it.
- Linked only, because their terms forbid automated reading or their pages do not permit it: 401 Games, Hobbiesville, Board Game Bliss, Untouchables, Deck Out Gaming, Game Knight, J&J Cards, Chimera Gaming, Danireon, GT Games, Always Games, The Mythic Store and Carta Magica.
- mtgcompare.app is linked for a wider comparison.

Prices appear together once every shop has answered, or after six seconds. One is called the cheapest only when all of them have.

Shops, delivery costs and the title matching are in `js/boxshops.js`. Run `node --test test/boxshops.test.mjs` after changing it.

Shops spread their products over many lists and add new ones with every set. `.github/workflows/lists.yml` runs `tools/find_lists.mjs` once a day to find the few lists per shop that hold all of its boxes and decks, and saves them to the `lists` branch for the app.

## Prices

Prices are TCGplayer's US dollar market prices, supplied by Scryfall and converted to Canadian dollars at the European Central Bank's daily rate (from frankfurter.dev). They refresh once a day, or with "Update prices". They are a guide, not what a Canadian shop will charge.

The lowest TCGplayer listing for each card is saved once a day to the `prices` branch by `.github/workflows/prices.yml`, using data from [TCGCSV](https://tcgcsv.com). Thank you, TCGCSV!

Tapping a card also looks up its current price and stock at Face to Face Games (facetofacegames.com), in Canadian dollars. Cards are looked up one at a time, only when opened. Some showcase cards are not matched and get a search link instead. 401 Games gets links only, because its terms do not allow automated reading. This project is not affiliated with any store.

## Good to know

- Everything is stored in this browser on this phone, about half a megabyte per page. Clearing its site data deletes it, so make a backup now and then.
- Foils cannot be told apart reliably from a photo, so cards are saved as regular unless they only exist in foil.
- Empty pockets are see-through. A card from a later page showing through is recognised as such, and the pocket counts as missing.
- Scanning a page twice never adds copies, and never removes cards you already have. The better photo of each card is kept, and so are your own corrections (`js/pages.js`).

## Mega Scanner 9000

What began here as the beta is an app of its own now: [Official MetroidJohn's Mega Scanner 9000](https://github.com/MetroidJohn/mega-scanner-9000). It recognizes cards from any set, single cards too, and has cards and settings of its own. `beta/` leads there.

## The card library

This repository also prepares the card library of Mega Scanner 9000. To know a card without being told its set, that app needs something to compare it with: a fingerprint of every paper card there is, about 12 MB, downloaded once. `.github/workflows/library.yml` runs `tools/library.py` once a week, which makes fingerprints of new cards from Scryfall's list and small pictures and adds them to the `library` branch. The app fetches what is new once a day.

## Running it

No build step: serve the folder with any static web server. The camera only works over `https://` or on `localhost`.

## How recognition works (`js/recognize.js`)

1. Slide a card-sized window over the photo to find cards, then fit the grid of pockets and straighten the page.
2. Compare each pocket's artwork with every card in the set, using fingerprints that ignore shadow and colour cast.
3. Let the recognised cards vote on which page this is, then use that to settle weaker matches and spot cards showing through.
4. Anything not clear is flagged instead of guessed.

## Tests

Accuracy tests use real card images, which are not stored here.

    npm install sharp
    python3 test/fetch-cards.py data tdm
    node test/simulate.mjs data tdm 10 ordered photo
    node test/photos.mjs data tdm my-photo.jpg
