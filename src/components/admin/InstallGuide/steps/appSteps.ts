import type { InstallValues } from './templates'
import type { Action, Step } from './trackMeta'

import type { AppTrackId } from '@/lib/clients/site'

import { kotlinScreen, reactNativeScreen, swiftScreen } from './appTemplates'

/**
 * For a developer adding the map to an app they already have, so never how to start a project. The
 * map has its own search, so its address carries the key and none of the place parameters that
 * SahajAtlasWeb's `docs/embedding.md` § "In a mobile app" also offers.
 */

const addTo = (file: string, value: string): Action => ({
  text: `Add these to \`${file}\`:`,
  snippet: { label: file, value, kind: 'xml' },
})

interface AppTrackSteps {
  /** Where the app keeps its settings, after "Add your key to". */
  keyPlace: string
  /** What else the project needs. */
  setUp: Action[]
  /** The map screen, given the atlas's origin. */
  screen: (origin: string) => Action[]
}

/** What differs per framework. `other-app` says in words what the pasted screens do. */
/** The app's own build setting, where the pasted screen can read it. */
const IOS_KEY = `<key>SahajAtlasKey</key>
<string>$(SAHAJ_ATLAS_KEY)</string>`

/** Location is for the map's "Find my location"; Photos is for saving a class's poster. */
const IOS_PERMISSIONS = `<key>NSLocationWhenInUseUsageDescription</key>
<string>Shows meditation classes near you.</string>
<key>NSPhotoLibraryAddUsageDescription</key>
<string>Saves a class poster to your photos.</string>`

/** ⚠ `property()` fails a build with no key. Without it the map opens under its own default key. */
const ANDROID_KEY = `android {
    buildFeatures.buildConfig = true
    defaultConfig.buildConfigField("String", "SAHAJ_ATLAS_KEY", "\\"\${property("SAHAJ_ATLAS_KEY")}\\"")
}`

const ANDROID_PERMISSIONS = `<!-- Above <application> -->
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />`

const ANDROID_MANIFEST = `${ANDROID_PERMISSIONS}

<!-- Inside <application> -->
<activity
    android:name=".AtlasActivity"
    android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden"
    android:windowSoftInputMode="adjustResize" />
<provider
    android:name=".AtlasFileProvider"
    android:authorities="\${applicationId}.atlas"
    android:exported="false"
    android:grantUriPermissions="true">
    <meta-data
        android:name="android.support.FILE_PROVIDER_PATHS"
        android:resource="@xml/atlas_files" />
</provider>`

const ANDROID_FILE_PATHS = `<paths>
    <cache-path name="atlas" path="atlas/" />
</paths>`

const APP_TRACKS: Record<AppTrackId, AppTrackSteps> = {
  'react-native': {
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
      addTo('Info.plist', IOS_PERMISSIONS),
      addTo('AndroidManifest.xml', ANDROID_PERMISSIONS),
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
    keyPlace: 'your build settings, in Xcode or your `.xcconfig` file',
    setUp: [addTo('Info.plist', `${IOS_KEY}\n${IOS_PERMISSIONS}`)],
    screen: (origin) => [
      {
        text: 'Create `AtlasScreen.swift` and paste this:',
        snippet: { label: 'AtlasScreen.swift', value: swiftScreen(origin), kind: 'swift' },
      },
      'Open it from your app: `AtlasScreen()` in SwiftUI, or `AtlasViewController()` in UIKit.',
    ],
  },
  kotlin: {
    keyPlace: '`gradle.properties`',
    setUp: [
      {
        text: 'Add this to the end of your app’s `build.gradle.kts`:',
        snippet: { label: 'build.gradle.kts', value: ANDROID_KEY, kind: 'kotlin' },
      },
      addTo('AndroidManifest.xml', ANDROID_MANIFEST),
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
  'other-app': {
    keyPlace: 'your app’s settings',
    setUp: [
      addTo('Info.plist', IOS_PERMISSIONS),
      addTo('AndroidManifest.xml', ANDROID_PERMISSIONS),
    ],
    screen: (origin) => [
      {
        text: 'Open this address in a full-screen WebView, with your key at the end. Turn on JavaScript and DOM storage:',
        snippet: { label: 'Map address', value: `${origin}/?key=`, kind: 'text' },
      },
      {
        text: 'Handle these in your app:',
        items: [
          `**Links:** open any link that leaves \`${new URL(origin).host}\` outside the WebView, \`tel:\`, \`mailto:\` and \`webcal:\` included. Do this for the page itself, not for the frames inside it.`,
          '**Back:** go back in the WebView before you close the screen.',
          '**Keyboard, on Android:** shrink the WebView to the space above it.',
          '**Location, on Android:** answer the WebView’s request with your app’s own permission.',
        ],
      },
      {
        text: 'For sharing and downloads, add `window.SahajAtlasHost` with a function `postMessage(text)` before the page loads. The map sends it JSON. Open the phone’s share sheet with it:',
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
      text: 'Open the map in your app and try these:',
      items: [
        '**Share**, on a class, opens the phone’s share sheet.',
        '**Add to calendar**, then **Download .ics file**, opens it too.',
        '**Find my location**, in the search field, asks for permission and moves the map.',
      ],
    },
    'Within a few seconds, this page shows that the map was opened.',
  ],
}

/** The steps for one framework, with the app's own key in the line that sets it. */
export function appSteps(
  track: AppTrackId,
  { apiKey, widgetUrl }: Pick<InstallValues, 'apiKey' | 'widgetUrl'>,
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
