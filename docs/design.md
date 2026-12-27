# Design system (iPhone app, v110)

The SwiftUI app was a set of plain grouped forms. v110 gives it one look, defined in `apps/ios/TransitPlanner/Theme.swift`, so every screen is built from the same few pieces.

## The look

- **One brand colour.** A deep teal (`AccentColor` in `Assets.xcassets`: #0F766E in light mode, a brighter #14B8A6 in dark mode). It tints buttons, links, the toggle and the app icon. `Theme.brand` is that colour in code.
- **Cards on a grouped page.** Content sits on rounded cards (`CardBackground`, corner 20, a hairline edge and a soft shadow) over the system grouped background (`Theme.page`). `.card()` puts any view on a card; `.cardRow()` makes a List row a card with no separator.
- **Rounded numerals.** Times and durations use `Font.timeStyle`: rounded, bold, with digits of equal width, so a column of times lines up and does not jitter when live times refresh.
- **One main action per screen.** `PrimaryButtonStyle` (full width, a soft teal gradient, a clear pressed and disabled state) for Plan journey and Follow; `PillButtonStyle` for small actions (Now).
- **Status in words and colour.** `StatusPill` shows a live note, a warning or a problem with a symbol and a tinted background (never colour alone). Colours: green on time, orange late or warning, red cancelled or missed, as before (`LiveColor`).
- **Line colours stay.** Route chips, the journey bar, the map lines and the step rail all use the same line colours (`RouteStyle`: T1 yellow, T4 blue, M1 teal and so on).
- **The app icon.** A route curve from an origin ring to a destination dot, white on the brand teal (`Assets.xcassets/AppIcon.appiconset`, 1024 px, generated, no transparency).

## What changed, screen by screen

- **Planner.** A large title; the trip switch; one search card holding From and To joined by a line, a swap button, the leave time with a Now pill, and the fare type; a full-width Plan journey button; a branded "Where to?" empty state; journey results as cards with large times, line chips, the bar, badges and status pills. Pull down to refresh live times. A light tap when Plan is pressed.
- **Journey.** The map is a rounded, shadowed card; the summary card has large times; Follow and Save are two buttons side by side; the steps are a timeline with a coloured rail, a node with the mode's symbol and the board and get-off times in rounded numerals.
- **Saved trips.** A bookmark badge on each row and a branded empty state.
- **Settings.** Labelled sections, the grouped page background and a prominent Save key button.
- **Unchanged inside the new frame:** Follow this journey, the several-stops form, walking directions, and the vehicle and notes section. They use the new background and tint but keep their layouts; they are next if the redesign is liked.

## Rules for new screens

1. Build from the pieces above; do not add a second accent colour.
2. Every tappable thing has an accessibility label, and the ones the screen tests use also have an identifier (`planButton`, `field-From`, `journeyCard-0`, `saveTripButton`, `settingsButton`, `savedButton`, `swapButton`, `tripMode`).
3. Colour never carries meaning alone: pair it with words or a symbol.
4. It must read at the largest text size and in dark mode; the screen tests take screenshots of both.
5. The web app keeps its own look; the words and rules stay shared through the engine.
