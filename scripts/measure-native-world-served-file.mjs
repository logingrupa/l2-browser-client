import { realpath } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';

const nativeStorePathPrefix = '/l2/';

export async function measurementServedFile(pathname, buildDirectory, nativeStoreDirectory) {
  const isNativeStorePath = pathname.startsWith(nativeStorePathPrefix);
  const servedRoot = isNativeStorePath ? nativeStoreDirectory : buildDirectory;
  const servedRelativePath = pathname === '/' ? 'index.html' : `.${isNativeStorePath ? pathname.slice(nativeStorePathPrefix.length - 1) : pathname}`;
  const filePath = await realpath(resolve(servedRoot, servedRelativePath));
  const relativePath = relative(servedRoot, filePath);
  if (relativePath === '' || relativePath === '..' || relativePath.startsWith(`..${sep}`) || /^[a-z]:/i.test(relativePath)) throw Error('Path escapes dist or public/l2');
  return { filePath, receiptPath: `${isNativeStorePath ? 'l2/' : ''}${relativePath.replaceAll('\\', '/')}` };
}
