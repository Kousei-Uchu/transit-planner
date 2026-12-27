# Music timed to the trip (very last, lowest priority)

Status: **specification only (8 December 2026), last in the order of work by instruction.** The owner's words: a Spotify integration "to time your music to your trip, taking into account your taste and preferences", and "optionally doing a best-effort speed/intensity sync" where faster, higher-energy songs land on fast roads.

## 1. What can be done

1. **Fit the queue to the trip.** Pick tracks so the total length matches the journey time and the last track ends near arrival. This needs only each track's length, which is in the basic track data. Replan when the ETA changes (delay, traffic): swap or trim the queue instead of cutting a song off.
2. **Respect taste.** Candidate tracks come from what the traveller already plays or saves. Which of Spotify's "top" and "saved" listings are still available to a new app must be checked when this starts; it was not checked.
3. **Intensity sync (optional).** Put high-energy songs on fast roads. Needs an energy measure per track; see section 2.

## 2. The blocker found on 7 December

Spotify closed several Web API endpoints to **new** apps on 27 November 2024: audio features (energy, tempo, danceability), audio analysis, and recommendations. This came from Spotify developer community announcements found in search (the thread titles; the Spotify post itself was not opened), so confirm on Spotify's developer pages before relying on it. If it is right:

- The "energy" number that the intensity sync would use is **not available** to a new app.
- Alternatives, none free of problems: the traveller tags songs or playlists as "high energy" (manual but reliable); use playlist names or genres as a rough guide; or a different music service with an energy measure (not researched). Apple Music and local files were not researched.
- Fitting the queue to the trip length (section 1, item 1) does not depend on those endpoints.

## 3. Other constraints (to confirm when started)

- Playing music from an app normally needs the Spotify app installed and a Premium account for control of playback. *Unverified.*
- Setup needs a Spotify developer app, and apps in development mode have user limits. *Unverified.*
- In NSW a Learner or Provisional driver may not use a phone while driving, hands-free included (`docs/road-navigation.md`, section 4). A queue must be set before the trip starts and should need no touch while moving.
- Everything stays on the device; the app does not send a trip to any server.

## 3b. Decided (Q13, owner, 8 December 2026)

The proposed start is accepted: fit the queue to the trip length, with songs or playlists tagged "high energy" by hand. The owner has **Spotify Premium**, so playback control is possible for them; the Spotify developer-app limits and the closed endpoints still have to be confirmed on Spotify's pages when this starts.

## 4. Order of work

Last. Start with the queue-length fit and manual tags; leave the intensity sync until a source of energy exists.
