import { join } from 'node:path';
import { verifyTorBundle, torBundleName } from '../dist-electron/main/tor-bundle.js';
import { findPageDeployment, requirePersonalContainment } from '../dist-electron/main/tor-deployment.js';

export default async function checkPersonalTor() {
  await verifyTorBundle(join('.runtime', 'tor-bundle', torBundleName));
  const deployment = await findPageDeployment().catch(cause => {
    throw Error('Personal build stopped. A protected worker deployment could not be verified.', { cause });
  });
  requirePersonalContainment(deployment);
}
