import fs from 'node:fs';
import path from 'node:path';
import { NoteItem } from '../src/core/types';

export function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 80) || 'untitled';
}

export class NotesFileMirror {
  private notesRoot: string;

  constructor(dataDir: string) {
    this.notesRoot = path.join(dataDir, 'notes');
    fs.mkdirSync(this.notesRoot, { recursive: true });
  }

  getNotesDir(notebookTitle?: string): string {
    if (!notebookTitle) return this.notesRoot;
    const dir = path.join(this.notesRoot, sanitizeFileName(notebookTitle));
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  writeNoteMarkdown(notebookTitle: string, note: NoteItem): string {
    const dir = this.getNotesDir(notebookTitle);
    const shortId = note.id.slice(0, 6);
    const fileName = `${sanitizeFileName(note.title)}_${shortId}.md`;
    const targetPath = path.join(dir, fileName);

    // If renamed, clean up previous file path if it was in our notes dir
    if (note.filePath && note.filePath !== targetPath && fs.existsSync(note.filePath)) {
      try {
        fs.unlinkSync(note.filePath);
      } catch {
        // ignore
      }
    }

    const frontmatter = [
      '---',
      `id: ${note.id}`,
      `notebook: "${notebookTitle.replace(/"/g, '\\"')}"`,
      `kind: ${note.kind}`,
      `updatedAt: ${new Date(note.updatedAt).toISOString()}`,
      '---',
      '',
      `# ${note.title}`,
      ''
    ].join('\n');

    fs.writeFileSync(targetPath, frontmatter + note.content, 'utf-8');
    return targetPath;
  }

  deleteNoteMarkdown(note: NoteItem): void {
    if (note.filePath && fs.existsSync(note.filePath)) {
      try {
        fs.unlinkSync(note.filePath);
      } catch {
        // ignore
      }
    }
  }
}
