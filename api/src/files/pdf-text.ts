import { spawn } from 'node:child_process';

const TEXT_TIMEOUT_MS = 60_000;
const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const OCR_TIMEOUT_MS = 180_000;
const MAX_OCR_BYTES = 100 * 1024 * 1024;

/** The tool is not installed; trying again will not help. */
export class PdfToolMissing extends Error {}

interface Run {
  command: string;
  args: string[];
  input: Uint8Array;
  timeoutMs: number;
  maxBytes: number;
  /** What to install when the command is missing. */
  install: string;
  /** Says what was too large, for the error. */
  tooLarge: string;
}

/**
 * Runs a PDF tool as a child process with a time limit and an output cap. The file goes in on
 * stdin and the result comes out on stdout, so no path is ever shared, and only PATH is passed on.
 */
function pipeThrough(run: Run): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(run.command, run.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: run.timeoutMs,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let failure = '';
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > run.maxBytes) {
        child.kill();
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      failure = (failure + chunk.toString('utf8')).slice(-300);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'ENOENT'
          ? new PdfToolMissing(`"${run.command}" is not installed. Install ${run.install}.`)
          : error,
      );
    });
    child.on('close', (code, signal) => {
      if (size > run.maxBytes) reject(new Error(run.tooLarge));
      else if (signal) reject(new Error(`Reading the PDF stopped after ${run.timeoutMs / 1000} s`));
      else if (code !== 0)
        reject(new Error(`The PDF could not be read (${failure.trim() || code})`));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(run.input);
  });
}

/** Reads the text layer of a PDF with poppler's pdftotext, keeping the page layout. */
export async function pdfText(command: string, pdf: Uint8Array): Promise<string> {
  const text = await pipeThrough({
    command,
    args: ['-layout', '-enc', 'UTF-8', '-q', '-', '-'],
    input: pdf,
    timeoutMs: TEXT_TIMEOUT_MS,
    maxBytes: MAX_TEXT_BYTES,
    install: 'poppler-utils',
    tooLarge: 'The PDF holds too much text to be an agreement',
  });
  return text.toString('utf8');
}

/**
 * Adds a text layer to a scanned PDF with OCRmyPDF (Tesseract, English). Pages that already have
 * text are left alone. The result is only read for its text; the stored file never changes.
 */
export function ocrPdf(command: string, pdf: Uint8Array): Promise<Buffer> {
  return pipeThrough({
    command,
    args: [
      '--quiet',
      '--skip-text',
      '--language',
      'eng',
      '--output-type',
      'pdf',
      '--optimize',
      '0',
      '--jobs',
      '1',
      '-',
      '-',
    ],
    input: pdf,
    timeoutMs: OCR_TIMEOUT_MS,
    maxBytes: MAX_OCR_BYTES,
    install: 'ocrmypdf and tesseract-ocr-eng',
    tooLarge: 'The PDF is too large to recognise',
  });
}
