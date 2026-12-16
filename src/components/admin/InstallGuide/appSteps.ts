import type { Action, Step } from './steps'

import {
  ANDROID_FILE_PATHS,
  ANDROID_KEY,
  ANDROID_MANIFEST,
  ANDROID_PERMISSIONS,
  IOS_KEY,
  IOS_PERMISSIONS,
  kotlinScreen,
  reactNativeScreen,
  swiftScreen,
} from './appTemplates'

/**
 * How an app shows the atlas: one screen that opens the map's own page in a WebView.
 *
 * **Written for a developer adding it to an app they already have**, so it says what to add and
 * never how to start a project.
 *
 * The map's own search is where people look for a place, so the address carries the app's key and
 * nothing else. The place parameters SahajAtlasWeb's `docs/embedding.md` § "In a mobile app" also
 * offers are for an app that has asked for a place before it opens the map.
 */

/** What the app is written in. `other` says in words what the pasted screens do. */
export type AppTrack = 'react-native' | 'swift' | 'kotlin' | 'other'

const infoPlist = (value: string): Action => ({
  text: 'Add these to `Info.plist`:',
  snippet: { label: 'Info.plist', value, kind: 'xml' },
})

const manifest = (value: string): Action => ({
  text: 'Add these to `AndroidManifest.xml`:',
  snippet: { label: 'AndroidManifest.xml', value, kind: 'xml' },
})

interface AppTrackSteps {
  label: string
  /** Where the app keeps its settings, after "Add your key to". */
  keyPlace: string
  /** What else the project needs. */
  setUp: Action[]
  /** The map screen, given the atlas's origin. */
  screen: (origin: string) => Action[]
}

export const APP_TRACKS: Record<AppTrack, AppTrackSteps> = {
  'react-native': {
    label: 'React Native',
    keyPlace: 'your `.env` file',
    setUp: [
      {
        text: 'Add these packages:',
        snippet: {
          label: 'Command',
          value:
            'npm install react-native-webview react-native-share react-native-safe-area-context && npx pod-install',
          kind: 'text',
        },
      },
      infoPlist(IOS_PERMISSIONS),
      manifest(ANDROID_PERMISSIONS),
    ],
    screen: (origin) => [
      {
        text: 'Create `AtlasScreen.jsx` and paste this. If your app does not use `react-native-dotenv`, change the first line to read the key your way:',
        snippet: {
          label: 'AtlasScreen.jsx',
          value: reactNativeScreen(origin),
          kind: 'javascript',
        },
      },
      'Open `AtlasScreen` from your app, as a full screen.',
    ],
  },
  swift: {
    label: 'Swift (iOS)',
    keyPlace: 'your build settings, in Xcode or your `.xcconfig` file',
    setUp: [infoPlist(`${IOS_KEY}\n${IOS_PERMISSIONS}`)],
    screen: (origin) => [
      {
        text: 'Create `AtlasScreen.swift` and paste this:',
        snippet: { label: 'AtlasScreen.swift', value: swiftScreen(origin), kind: 'swift' },
      },
      'Open it from your app: `AtlasScreen()` in SwiftUI, or `AtlasViewController()` in UIKit.',
    ],
  },
  kotlin: {
    label: 'Kotlin (Android)',
    keyPlace: '`gradle.properties`',
    setUp: [
      {
        text: 'Add this to the end of your app’s `build.gradle.kts`:',
        snippet: { label: 'build.gradle.kts', value: ANDROID_KEY, kind: 'kotlin' },
      },
      manifest(ANDROID_MANIFEST),
      {
        text: 'Create `res/xml/atlas_files.xml` and paste this:',
        snippet: { label: 'atlas_files.xml', value: ANDROID_FILE_PATHS, kind: 'xml' },
      },
    ],
    screen: (origin) => [
      {
        text: 'Create `AtlasActivity.kt` beside your main activity and paste this. Change the first line to your own package:',
        snippet: { label: 'AtlasActivity.kt', value: kotlinScreen(origin), kind: 'kotlin' },
      },
      'Open it from your app: `startActivity(Intent(this, AtlasActivity::class.java))`.',
    ],
  },
  other: {
    label: 'Something else',
    keyPlace: 'your app’s settings',
    setUp: [infoPlist(IOS_PERMISSIONS), manifest(ANDROID_PERMISSIONS)],
    screen: (origin) => [
      {
        text: 'Open this address in a full-screen WebView, with your key at the end. Turn on JavaScript and DOM storage:',
        snippet: { label: 'Map address', value: `${origin}/?key=`, kind: 'text' },
      },
      {
        text: 'Handle what a WebView leaves to your app:',
        items: [
          `**Links:** when the whole page would leave \`${new URL(origin).host}\`, open the link with the phone instead, \`tel:\`, \`mailto:\` and \`webcal:\` included. Leave the frames inside the map alone.`,
          '**Back:** go back inside the WebView before you close the screen.',
          '**Keyboard, on Android:** shrink the WebView to the space above it.',
          '**Location, on Android:** answer the WebView’s request with your app’s own permission.',
        ],
      },
      {
        text: 'For sharing and downloads, add an object `window.SahajAtlasHost` with a function `postMessage(text)` before the page loads. The map sends it JSON, and your app opens the phone’s share sheet:',
        items: [
          'A page: `{"type":"share","url":"…","title":"…"}`. The `title` may be missing.',
          'A file: `{"type":"file","name":"…","mimeType":"…","data":"…"}`. The `data` is base64.',
          'Ignore any other `type`.',
        ],
      },
    ],
  },
}

const TRY_IT: Step = {
  id: 'try-it',
  title: 'Try it',
  unobservable: true,
  actions: [
    {
      text: 'Open the map in your app and try these. The screen you added already handles them:',
      items: [
        '**Share**, on a class, opens the phone’s share sheet.',
        '**Add to calendar**, then **Download .ics file**, opens it too.',
        '**Find my location**, in the search field, asks for permission and moves the map.',
      ],
    },
    'Press **Refresh** on this page. The list shows the map as opened.',
  ],
}

/** The steps for one framework, with the app's own key in the line that sets it. */
export function appSteps(
  track: AppTrack,
  { apiKey, widgetUrl }: { apiKey: string; widgetUrl: string },
): Step[] {
  const { keyPlace, screen, setUp } = APP_TRACKS[track]
  return [
    {
      id: 'set-up',
      title: 'Set up your project',
      actions: [
        {
          text: `Add your key to ${keyPlace}:`,
          snippet: { label: 'Your key', value: `SAHAJ_ATLAS_KEY=${apiKey}`, kind: 'text' },
        },
        ...setUp,
      ],
    },
    { id: 'app-screen', title: 'Add the map screen', actions: screen(new URL(widgetUrl).origin) },
    TRY_IT,
  ]
}
