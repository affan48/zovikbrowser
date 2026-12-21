const publisher = process.env.ZOVIK_PUBLISHER_DN;
const feed = new URL(process.env.ZOVIK_UPDATE_FEED);
if (!feed.pathname.endsWith('/') || !publisher?.startsWith('CN=') || feed.protocol !== 'https:' || feed.username || feed.password || feed.search || feed.hash) {
  throw Error('A trusted certificate subject and a dedicated HTTPS feed are required.');
}
module.exports = {
  extends: './electron-builder.yml',
  artifactName: 'ZOVIK-Setup-${version}-x64.exe',
  extraMetadata: { zovikRelease: { publisher, feed: feed.href } },
  publish: [{provider: 'generic', url: feed.href}],
  win: { forceCodeSigning: true, verifyUpdateCodeSignature: true, publisherName: [publisher] },
};
