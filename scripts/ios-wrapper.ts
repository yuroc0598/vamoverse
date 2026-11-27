export function wrapperDisabled(): boolean {
  return process.env.IOS_WRAPPER_DISABLED?.trim().toLowerCase() !== 'false'
}

export const WRAPPER_DISABLED_MESSAGE =
  'The Capacitor web wrapper (ios-wrapper/) is disabled; the native app replaces it. Use npm run ios:sim:native, ' +
  'npm run test:ios-native, or open ios-native/Vamoverse.xcodeproj. To use the wrapper anyway: IOS_WRAPPER_DISABLED=false npm run <command>.'

if (require.main === module && wrapperDisabled()) {
  console.error(WRAPPER_DISABLED_MESSAGE)
  process.exit(1)
}
