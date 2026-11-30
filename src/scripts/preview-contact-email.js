import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildContactConfirmationEmail, formatReferenceId } from '../modules/contact/mail.js';

/**
 * Renders a sample contact confirmation email to temporary HTML and text files
 * for quick visual inspection in a browser or text editor.
 * @returns {Promise<void>}
 */
async function main() {
  const sampleId = '674a1f9c8b2e4d0012ab34cd';
  const { subject, text, html } = buildContactConfirmationEmail({
    name: 'Aarav Sharma',
    siteUrl: 'https://devendramukati.dev',
    referenceId: formatReferenceId(sampleId),
  });

  const outDir = os.tmpdir();
  const htmlPath = path.join(outDir, 'preview.html');
  const txtPath = path.join(outDir, 'preview.txt');

  await Promise.all([
    writeFile(htmlPath, html, 'utf8'),
    writeFile(txtPath, `Subject: ${subject}\n\n${text}\n`, 'utf8'),
  ]);

  console.log(`Subject: ${subject}`);
  console.log(`HTML preview written to: ${htmlPath}`);
  console.log(`Text preview written to: ${txtPath}`);
}

main().catch((err) => {
  console.error('Failed to generate email preview:', err);
  process.exitCode = 1;
});
