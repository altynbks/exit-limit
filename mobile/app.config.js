const { existsSync } = require('node:fs')

module.exports = ({ config }) => {
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON || './google-services.json'
  if (!existsSync(googleServicesFile)) return config
  return {
    ...config,
    android: { ...config.android, googleServicesFile },
    extra: { ...config.extra, androidPushConfigured: true },
  }
}
