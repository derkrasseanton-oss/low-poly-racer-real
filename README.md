# Low Poly Racer

Ein 3D-Rennspiel für den Browser im Stil von **Kenneys „Starter Kit Racing“**: Low-Poly-Trucks und ein Motorrad fahren auf Rundkursen aus **Streckenkacheln**, umgeben von **realistischer Natur** (Gras, Blumen, Bäume, Wasser, Licht und Schatten). Läuft auf **PC und Handy** und hat einen **Multiplayer für bis zu 8 Spieler**, der ohne eigenen Server funktioniert. Das Spiel ist so gebaut, dass du es kostenlos über **GitHub Pages** hosten kannst.

## Was drin ist

- **Kenneys System:** Die Strecken werden wie die GridMap im Kit aus Kacheln gelegt (Gerade, 90°-Kurve, Start/Ziel mit Torbogen). Dazu kommen Kenneys Bodenwellen und Zeltplätze.
- **Strecke wählen:** *Fertige Strecken* (neun Kurse mit viel Deko: Herbstallee, Waldring, Winterpass, Strandpiste, Schlammpiste, Wüstenrallye, Canyon-Sprünge, Nachtrennen, Bergpass), *Zufall* (jede Nummer 1–99999 ist ein eigener Kurs, Nr. 0 ist der Original-Kurs aus dem Starter Kit) oder *Eigene* (aus dem Strecken-Editor).
- **Beläge:** Asphalt, **Schlamm** (rutschig, langsamer, Pfützen und Furchen, Schlammbrocken, das Auto wird dreckig, Schlamm spritzt auf den Bildschirm), **Sand** (etwas rutschig, Staubwolken, feines Korn und Windrippel; Reifen graben sichtbare Rillen mit aufgeworfenem Rand) und **Wasserdurchfahrten** (die Strecke führt quer durch einen Fluss oder eine Lagune mit flachem Ufer und Schaumrand; bremsen stark, Gischt, Bugwelle und Schaum, waschen das Auto wieder sauber).
- **Höhe:** Strecken mit Steigungen, Gefällen und Hochstraßen auf Betonmauern (fertige Strecken, viele Zufallsstrecken und im Editor mit „Höher/Tiefer“, bis 4 Stufen = 8 m). Bergauf wird man etwas langsamer, bergab schneller.
- **Mehrere Ebenen:** Eine Strecke darf sich selbst kreuzen. Die eine Fahrbahn führt dann auf einer **Brücke** über die andere hinweg, die durch eine **Unterführung** mit Betonwiderlagern fährt. Autos auf Brücke und Unterführung stoßen nicht zusammen.
- **Bergpass** (neue fertige Strecke): Serpentinen bis 8 m Höhe mit Stützmauern, in den Fels gehauene Abschnitte, Brücke über die eigene Strecke, Sprungschanze ganz oben, Wasserfall mit Becken und Gischt, Kirschbäume, Blumenfelder, Schlammgrube, Steinmauern, Pavillons am Start, eine Bahnbrücke mit fahrendem Zug am türkisen Strand.
- **Welt „Bergland“:** grüne Hänge, Tannen, Felsen, große gelbe und weiße Blumenfelder, rosa Kirschbäume und Meer mit Lichtmustern im flachen Wasser.
- **Strecken-Deko:** rot-weiße Randsteine in allen Kurven, „SLOW“ vor Haarnadelkurven, Pfeil-Chevrons am Anfang langer Geraden.
- **Kirschblüten:** rosa Bäume lassen Blüten fallen, darunter liegt ein Blütenteppich, den die Autos auf „Hoch“ aufwirbeln.
- **Große Laubbäume**, deren Kronen über die Strecke ragen und über dem eigenen Auto durchsichtig werden, damit man immer sieht, wohin man fährt.
- **Regen:** nasse, glänzende Fahrbahn mit Regentropfen-Ringen, Pfützen und große Wasserflächen quer über die Fahrbahn (auf „Hoch“ spiegeln sich Himmel und Bäume), Spritzer, nasses Laub, weiße Richtungspfeile vor Kurven.
- **Fahrzeuge aus dem Kit:** Pickup, Rancher, Surfer, Kombi und Motorrad.
- **Lackiererei** (Hauptmenü → Garage → „Lackiererei“): Lackfarbe und Zweitfarbe (10 Vorgaben oder jede eigene Farbe), Muster (Einfarbig, Rennstreifen, Seitenstreifen, Zweifarbig, Karo, Flammen), Lackart (Glanz, Metallic, Matt, Chrom) und eine Startnummer 1–99 auf den Türen. Mitspieler sehen die Lackierung im Multiplayer, KI-Gegner bekommen eigene Lackierungen.
- **Sichtbarer Schaden** (Renn-Einstellung „Schaden“: Aus, Sichtbar, Sichtbar + langsamer): Bei harten Treffern gegen Banden oder andere Autos wird die Karosserie an der Aufprallstelle eingedrückt (Front, Heck, Seiten), mit Kratzern und blankem Blech. Stark beschädigte Autos qualmen aus dem Motorraum; bei „Sichtbar + langsamer“ verliert das Auto bis zu 20 % Höchstgeschwindigkeit. Im Multiplayer gilt die Einstellung des Gastgebers.
- **Fahrphysik wie im Kit:** Das Gas stellt eine Fahrstufe ein, das Fahrzeug dreht schnell und rutscht um die Ecken. Lange Drifts laden einen Boost auf.
- **Kenney-Kamera:** feste Schrägansicht von oben, die beim schnellen Fahren herauszoomt. Alternativ Verfolger-, Hoch- und Nahkamera.
- Kenneys Sounds für Motor, Reifenquietschen und Aufprall, dazu die typischen Rauchwolken. Beim Driften bleibt dichter Rauch lange in der Luft hängen, Bremsspuren bleiben auf dem Asphalt liegen, Scheinwerfer und Rücklichter leuchten auch am Tag (Bremslicht beim Bremsen heller).
- 6 Welten: Blumenwiese, Tropenstrand, Herbstwald, Winterland, Canyon, Bergland.
- Tag, Abend oder Nacht (mit Scheinwerfern und Laternen). Wetter: klar, Regen, Gewitter, Schnee, Schneesturm oder Nebel, jeweils mit eigenen Effekten.
- KI-Gegner, Runden- und Bestzeiten, Minimap, Ergebnisliste.
- Touch-Steuerung mit **Richtungs-Joystick** (oder Pfeiltasten/Schieberegler), Auto-Gas, Lenkhilfe und Vibration. Dazu Tastatur und Controller.
- **Hauptmenü im Racing-Stil:** schräge Menüleisten, Garage mit großem Fahrzeugbild und Werte-Balken (Tempo, Beschleunigung, Grip, Wendigkeit), Lackierung und Fahrername, wechselnde Tipps. Auf dem Handy steht die Garage unter den Menüleisten.
- Die Grafikqualität passt sich automatisch an das Gerät an (Niedrig/Mittel/Hoch, dazu dynamische Auflösung). Auf „Hoch“ gibt es zusätzlich:
  - **Umgebungsverdeckung** (weiche Schatten in Ecken, an Bandenfüßen, unter Autos und im Gras) und **weiche Kontaktschatten** (scharf direkt am Objekt, weich weiter weg) mit 4096er-Schattenkarte.
  - **Echte Spiegelungen** in Pfützen, auf nassem Asphalt, im Wasser der Schlammrillen und in Flüssen (Himmel, Bäume, Banden, Autos).
  - **Tiefe 3D-Schlammschicht**, in die die Reifen Rillen graben; darin steht Wasser mit Regenringen. **3D-Schlammbrocken** fliegen von den Reifen weg und bleiben eine Weile auf der Strecke liegen.
  - **Laubteppich** mit Laubhaufen auf Herbststrecken: Autos wirbeln die Blätter auf, sie segeln und landen neu.
  - **Wandernde Wolkenschatten** bei Sonne, **Scheinwerfer** auch bei Regen am Tag.
  - Bloom, Miniatur-Unschärfe, Nachschärfen, kräftigere Farbabstimmung, leichte Vignette, Linsen-Farbsäume und Filmkorn (die Bildschirm-Effekte sind abschaltbar).
  - `?ao=0` in der Adresse schaltet die Umgebungsverdeckung zum Vergleich ab.
- **Sprungschanzen** mit echten Sprüngen, eine **dicke 3D-Schneedecke** auf der Straße (Schneefall und Winterland), in die die Reifen tiefe Furchen graben und an den Banden Schneewehen, spiegelnde **Pfützen** bei Regen, Laub, Zäune und Zuschauer.
- **Strecken-Editor** (siehe unten): eigene Kurse bauen, testen, speichern, teilen und im Einzel- und Multiplayer fahren.

## Auf GitHub veröffentlichen (GitHub Pages)

1. Melde dich bei [github.com](https://github.com) an (oder lege ein kostenloses Konto an).
2. Klicke oben rechts auf **+** → **New repository**. Gib einen Namen ein, z. B. `low-poly-racer`, wähle **Public** und klicke auf **Create repository**.
3. Entpacke die ZIP-Datei auf deinem Computer.
4. Klicke im neuen Repository auf **uploading an existing file** (oder **Add file → Upload files**). Ziehe **den Inhalt** des entpackten Ordners in das Fenster, also `index.html` und die Ordner `assets`, `css`, `js`, `kenney`, `lib` usw., nicht den äußeren Ordner selbst. Danach unten auf **Commit changes** klicken.
5. Gehe im Repository auf **Settings → Pages**. Wähle bei **Source** die Option **Deploy from a branch**, bei **Branch** `main` und `/ (root)`, und klicke auf **Save**.
6. Nach 1–2 Minuten ist das Spiel online unter:
   `https://DEIN-GITHUB-NAME.github.io/low-poly-racer/`

Diesen Link kannst du an Freunde schicken. Er funktioniert auf PC, Tablet und Handy.

> Tipp fürs Handy: Öffne den Link und wähle im Browser-Menü **„Zum Home-Bildschirm hinzufügen“**. Dann startet das Spiel wie eine App im Vollbild.

## Multiplayer

1. Ein Spieler tippt auf **Multiplayer → Raum erstellen** und bekommt einen 5-stelligen **Raum-Code**.
2. Mit **Link kopieren** oder **Teilen** schickt er den Einladungslink an die anderen. Alternativ geben sie den Code unter **Multiplayer → Beitreten** ein.
3. Der Host stellt Welt, Tageszeit, Wetter, Runden, KI-Gegner und Strecke ein und startet das Rennen.

**So funktioniert es:** GitHub Pages kann nur Dateien ausliefern und keinen Spielserver betreiben. Darum verbinden sich die Geräte direkt miteinander (WebRTC über die Bibliothek [PeerJS](https://peerjs.com)). Nur zum Finden der Mitspieler wird kurz der kostenlose öffentliche PeerJS-Vermittlungsserver benutzt. Die Spieldaten selbst laufen direkt zwischen den Geräten, der Host ist dabei der Mittelpunkt.

**Wenn das Verbinden nicht klappt:**
- Manche Firmen-, Schul- oder Hotelnetze blockieren WebRTC. Probiere es dann im WLAN zu Hause oder über mobile Daten.
- Alle Spieler müssen dieselbe Version des Spiels öffnen (gleicher Link).
- Ist der öffentliche PeerJS-Server einmal überlastet, kannst du einen eigenen betreiben: Auf einem Server mit Node.js `npx peer --port 9000` starten und in `js/config.js` bei `PEER_SERVER` z. B. `{ host: 'dein-server.de', port: 443, path: '/', secure: true }` eintragen.

## Steuerung

| Aktion | PC | Controller | Handy |
|---|---|---|---|
| Gas / Bremse (Rückwärts) | W / S oder ↑ / ↓ | RT / LT | Auto-Gas, BREMSE |
| Lenken | A / D oder ← / → | linker Stick | Joystick links |
| Driften | Leertaste | B | DRIFT |
| Kamera wechseln | C | Y | Pause-Menü |
| Zurück auf die Strecke | R | Back | – |
| Pause | Esc oder P | Start | Pause-Taste oben rechts |
| Ton an/aus | M | – | Einstellungen |

**Handy-Joystick:** Setze den Daumen irgendwo auf die linke Bildschirmhälfte und ziehe in die Richtung, in die das Fahrzeug auf dem Bildschirm fahren soll. Es lenkt dann selbst dorthin, egal wie es gerade steht. Wer lieber klassisch links/rechts lenkt, stellt unter **Einstellungen → Handy-Steuerung** auf Pfeiltasten oder Schieberegler um.

## Strecken-Editor

Im Hauptmenü auf **Strecken-Editor**. Der Editor hat fünf Bereiche:

- **Strecke:** Mit gedrückter Maus oder dem Finger über die Kacheln ziehen. Zurückziehen löscht wieder, zum grünen Startpunkt ziehen schließt die Runde. **Brücken:** Zieh die Strecke quer über eine gerade Kachel – dort entsteht eine Kreuzung, die zweite Überfahrt liegt automatisch eine Stufe höher auf einer Brücke, und die Kachel danach geht geradeaus weiter. Direkt vor und hinter der Brücke braucht es eine Gerade (für die Steigung); mit **Höher/Tiefer** kannst du die Brücke noch höher legen. Auf einer fertigen Runde von einer Stelle zur anderen ziehen leitet die Strecke um. Dazu Löschen, Start/Ziel setzen, Richtung umkehren und als Vorlage eine fertige Strecke, eine Zufallsstrecke oder das Kenney-Original.
- **Teile:** Rampe, Bodenwelle und Boost-Feld auf gerade Kacheln setzen (Bodenwelle und Boost je nach Tippstelle links, mittig oder rechts). Unter **Belag** Kacheln zu Asphalt, Schlamm, Sand oder Wasser machen. Mit **Höher/Tiefer** Kacheln anheben oder absenken (bis 4 Stufen): Steigungen entstehen automatisch auf Geraden, Kurven und Start/Ziel bleiben flach.
- **Gelände:** Wahl zwischen **Selbst bauen** (Standard für neue Strecken: kein Zufallsgelände, keine automatischen Bäume, Felsen, Zäune, Laternen oder Zuschauer – nur was du baust) und **Automatisch** (das Spiel ergänzt Hügel und Natur). Pinsel zum **Anheben, Absenken, Glätten, Ebnen** und **See graben** (unter dem Wasserspiegel entsteht ein See), dazu Hügel/Senke als Stempel. Unter **Boden malen** Wiese, Blumenwiese, Rasen, Erde, Sand oder Fels malen – Gras und Blumen wachsen im Spiel nur dort, wo Wiese gemalt ist. Pinselgröße und Stärke stehen rechts im Eigenschaften-Panel.
- **Objekte:** über 40 Objekte in drei Kategorien, jeweils mit Vorschaubild:
  - *Natur:* Laubbaum, Nadelbaum, Palme, Kaktus, Busch, großer Baum, Herbstbäume (orange, rot, gelb), Kirschbaum (groß und klein, mit fallenden Blüten), Fels, großer Fels, Steine, Tafelberg, Blumen, Wasserfall (mit Becken und Gischt, die Größe bestimmt die Höhe), Schlammgrube (mit Reifen und Steinmauer).
  - *Rennstrecke:* Reifenstapel, Reifenwand, Pylone, Strohballen, Absperrgitter, Holzzaun, Kurvenschild, Werbebanner, Zielflagge, Laterne (leuchtet nachts), Torbogen, Steinmauer.
  - *Bauten & Leute:* Zuschauer, Tribüne mit Publikum, Zelt, Holzhütte, Boxengarage, Turm, Fässer, Kisten, Pavillon (rot-weiß), Bahngleis, Zug.
  Ein Geisterbild zeigt, wo das Objekt landet. Klicken setzt eins, Ziehen setzt mehrere im passenden Abstand. Drehung und Größe stellst du rechts ein (oder zufällig). Mit **Auswählen** ein Objekt anklicken, verschieben, drehen, vergrößern, duplizieren oder löschen; der **Radierer** löscht alles unter dem Pinsel.
- **Welt:** Welt, Tageszeit und Wetter für die Probefahrt.

**Testen ▶** startet sofort eine Probefahrt, über das Pause-Menü kommst du zurück in den Editor. **Speichern** legt die Strecke im Browser ab. Danach erscheint sie im Einzelspieler- und im Multiplayer-Menü unter **Strecke**. Im Multiplayer bekommen alle Mitspieler die Strecke automatisch vom Host. Mit **Teilen** bekommst du einen Strecken-Code (oder eine Datei), den Freunde über **Import** laden. Rückgängig/Wiederholen: Strg+Z / Strg+Y.

PC: rechte oder mittlere Maustaste (oder Umschalt + Ziehen) verschiebt die Ansicht, das Mausrad zoomt, Q/E dreht, T schaltet die Draufsicht um, 1–5 wechselt den Bereich, G blendet das Raster ein/aus, V wählt Auswählen. Objekte: R drehen (Umschalt+R zurück), [ und ] Größe bzw. Pinselgröße, Entf löschen, Strg+D duplizieren, Esc Auswahl aufheben. Handy: mit zwei Fingern verschieben und zoomen, Datei-Funktionen stehen hinter ☰.

## Lokal testen

Weil das Spiel JavaScript-Module nutzt, funktioniert ein Doppelklick auf `index.html` nicht. Starte im Projektordner einen kleinen Webserver, zum Beispiel:

```bash
python3 -m http.server 8000
```

Dann im Browser `http://localhost:8000` öffnen.

## Anpassen

- `js/props.js`: Objekt-Katalog des Editors (Geometrie, Vorschaubilder); `js/land.js`: selbst gebaute Landschaft (Höhen- und Bodenraster).
- `js/hq.js`: Effekte der Stufe „Hoch“ (Umgebungsverdeckung, weiche Schatten, Spiegelung, Schlammbrocken, Laubteppich, Wolkenschatten).
- `js/config.js`: Fahrzeuge (Tempo, Beschleunigung, Grip, Drehrate), Farben, Kachelgröße, Welten, Tageszeiten, Wetter und Grafikstufen.
- `js/track.js`: Streckengenerator. Der Original-Kurs steht dort als Liste von Rasterzellen (`KENNEY_CELLS`). So kannst du auch eigene Kurse eintragen.
- `tools/make_textures.py`: erzeugt die Landschafts-Texturen in `assets/` neu (benötigt Python mit `numpy`, `opencv-python` und `pillow`).

## Dateien

```
index.html            Startseite mit Menüs und HUD
css/style.css         Aussehen der Oberfläche
js/main.js            Start, Renderer, Bloom-Effekt
js/game.js            Spielablauf, Einzelspieler, Multiplayer-Logik
js/editor.js          Strecken-Editor
js/maps.js            fertige Strecken (Kachelweg + Thema, Deko wird daraus erzeugt)
js/kenney.js          lädt Kenneys Modelle, färbt Fahrzeuge um, Vorschaubilder
js/track.js           Kachel-Streckengenerator, Kollisionsdaten, Kachel-Meshes
js/world.js           Gelände, Wasser, Himmel, Licht, Pflanzen, Deko
js/scenery.js         Wasserfall, Schlammgrube, Bahn mit Zug, Kirschblüten, Randsteine, Fahrbahn-Schriften
js/car.js             Fahrzeuge und Fahrphysik (nach Kenneys vehicle.gd)
js/camera.js          Kenney-Kamera und weitere Kameras
js/ai.js              KI-Fahrer
js/weather.js         Regen, Gewitter, Schnee, Nebel, Blätter, Glühwürmchen …
js/screenfx.js        Tropfen und Frost auf dem Bildschirm
js/vegetation.js      Bäume, Gras, Felsen
js/effects.js         Rauch, Funken, Reifenspuren
js/net.js             Multiplayer (PeerJS)
js/ui.js, input.js, audio.js, assets.js, util.js
kenney/               Modelle, Textur, Sounds und Rauch-Sprite aus dem Starter Kit Racing
lib/                  three.js und PeerJS (lokal eingebunden)
assets/               Landschafts-Texturen (prozedural erzeugt)
```

## Lizenzen

- Fahrzeuge, Streckenkacheln, Sounds und Rauch-Sprite: [Kenney – Starter Kit Racing](https://github.com/KenneyNL/Starter-Kit-Racing), **CC0** (gemeinfrei, siehe `kenney/LICENSE.txt`). Die Fahrphysik und Kamera sind an den MIT-lizenzierten Code des Kits angelehnt.
- Schriften [Russo One](https://fonts.google.com/specimen/Russo+One) und [Exo 2](https://fonts.google.com/specimen/Exo+2) – SIL Open Font License, lokal eingebettet (`assets/fonts/OFL.txt`), dadurch keine Verbindung zu Google Fonts nötig.
- [three.js](https://threejs.org) – MIT-Lizenz (`lib/three-LICENSE.txt`)
- [PeerJS](https://peerjs.com) – MIT-Lizenz (`lib/peerjs-LICENSE.txt`)
- Die Landschafts-Texturen wurden mit `tools/make_textures.py` selbst erzeugt und dürfen frei verwendet werden.
