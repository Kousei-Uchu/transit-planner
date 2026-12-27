# Transit Planner, SwiftUI app

The native iPhone app (`docs/ios-native-swiftui.md` sections 5.1 to 5.4). It runs the project's TypeScript engine inside JavaScriptCore through `packages/bridge`.

1. On a Mac with Xcode: `brew install xcodegen`.
2. `bash apps/ios/scripts/prep.sh` (from the project folder, after `npm install`).
3. Open `apps/ios/TransitPlanner.xcodeproj`, choose your team under Signing & Capabilities, and run on a simulator or your iPhone.
4. Tests: Product > Test, or `bash scripts/pending-tests.sh`, which does steps 2 and 4 for you.

`TransitPlanner.xcodeproj`, `TransitPlanner/Resources/` and `Golden/` are made by step 2 and are not kept in the repository.
