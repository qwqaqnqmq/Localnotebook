export type SourceType = 'pdf' | 'markdown' | 'course' | 'web';
export type SourceStatus = 'pending' | 'indexing' | 'ready' | 'error';
export type LearningMode = 'rigorous' | 'socratic' | 'problem_solving' | 'feynman';

export interface Notebook {
  id: string;
  title: string;
  description: string;
  customInstruction?: string;
  createdAt: number;
  updatedAt: number;
  sourceCount?: number;
  noteCount?: number;
}

export interface Source {
  id: string;
  notebookId: string;
  title: string;
  type: SourceType;
  filePath?: string;
  url?: string;
  status: SourceStatus;
  errorMessage?: string;
  pageCount?: number;
  chunkCount: number;
  enabled: boolean;
  fileSize?: number;
  createdAt: number;
  updatedAt: number;
}

export interface Chunk {
  id: string;
  sourceId: string;
  notebookId: string;
  chunkIndex: number;
  text: string;
  pageNumber?: number;
  heading?: string;
  timestampSec?: number;
  embedding?: number[];
}

export interface Citation {
  index: number;
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  sourceType: SourceType;
  pageNumber?: number;
  heading?: string;
  timestampSec?: number;
  snippet: string;
}

export interface ChatMessage {
  id: string;
  notebookId: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: Citation[];
  modelName?: string;
  createdAt: number;
}

export type NoteKind =
  | 'note'
  | 'study_guide'
  | 'concepts'
  | 'quiz'
  | 'mindmap'
  | 'podcast_script'
  | 'weakness_review';

export interface NoteItem {
  id: string;
  notebookId: string;
  title: string;
  kind: NoteKind;
  content: string;
  filePath?: string;
  createdAt: number;
  updatedAt: number;
}

export type ProviderKind = 'openai-compatible' | 'gemini' | 'ollama';

export interface AIProviderProfile {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
  embeddingModel?: string;
  temperature?: number;
}

export type AccentColor = 'blue' | 'orange' | 'pink' | 'purple' | 'cyan';
export type UIStyle = 'gemini' | 'claude' | 'minimal';
export type FontStyle = 'claude' | 'standard';

export interface AppSettings {
  activeProviderId: string;
  providers: AIProviderProfile[];
  theme: 'light' | 'dark' | 'system';
  uiStyle?: UIStyle;
  fontStyle?: FontStyle;
  accentColor?: AccentColor;
  activeTeacherId?: string;
  customTeachers?: TeacherProfile[];
  agentConfigs?: AgentConfig[];
  topK: number;
  syncPort: number;
  syncToken: string;
  mobileSyncUrl: string;
  mobileSyncToken: string;
}

export interface SearchHit {
  chunk: Chunk;
  sourceTitle: string;
  sourceType: SourceType;
  notebookId: string;
  notebookTitle?: string;
  score: number;
  snippet: string;
}

export interface SyncServerStatus {
  running: boolean;
  port: number;
  token: string;
  urls: string[];
}

export interface NotebookBundle {
  notebook: Notebook;
  sources: Source[];
  chunks: Chunk[];
  messages: ChatMessage[];
  notes: NoteItem[];
}

export type WebResearchCategory = 'paper' | 'encyclopedia' | 'course' | 'textbook';

export interface WebResearchItem {
  id: string;
  title: string;
  url: string;
  pdfUrl?: string;
  sourceName: string;
  category: WebResearchCategory;
  snippet: string;
  authors?: string;
  year?: number;
  citationsCount?: number;
}

export interface TeacherProfile {
  id: string;
  name: string;
  role: string;
  badge: string;
  accent: string;
  description: string;
  systemPrompt: string;
  isCustom?: boolean;
}

export interface StudyTask {
  id: string;
  notebookId?: string;
  title: string;
  phase: string;
  priority: 'high' | 'medium' | 'low';
  completed: boolean;
  dueDate?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MasteryCard {
  id: string;
  notebookId: string;
  concept: string;
  summary: string;
  question: string;
  answer: string;
  level: 0 | 1 | 2; // 0: 未掌握, 1: 模糊, 2: 已精通
  reviewCount: number;
  updatedAt: number;
}

export type AgentInputMode = 'stdin' | 'arg' | 'file';

export interface AgentConfig {
  id: string;
  name: string;
  command: string;
  argsTemplate: string;
  inputMode: AgentInputMode;
  cwd?: string;
  timeoutSec: number;
  enabled: boolean;
  description: string;
  isCustom?: boolean;
}

export interface LocalAgentStatus {
  id: string;
  name: string;
  command: string;
  installed: boolean;
  resolvedPath?: string;
  description: string;
}

export interface BookTocInfo {
  sourceId: string;
  title: string;
  type: Source['type'];
  pageCount?: number;
  chunkCount: number;
  toc: string;
}

export interface SourcePagesResult {
  sourceId: string;
  title: string;
  pageCount?: number;
  startPage: number;
  endPage: number;
  pages: Array<{ pageNumber: number; text: string }>;
}

export interface ReadingPosition {
  sourceId: string;
  sourceTitle: string;
  sourceType: Source['type'];
  pageNumber?: number;
  totalPages?: number;
}

export interface AgentDbTraceStep {
  id: string;
  tool: 'toc' | 'search' | 'read_pages' | 'reading_pos' | 'inherit' | 'fallback' | 'chapter_map' | 'memory';
  label: string;
  detail?: string;
  status: 'running' | 'done';
}

export interface BookChapterEntry {
  id: string;
  sourceId: string;
  notebookId: string;
  chapterIndex: number;
  title: string;
  startPage: number;
  endPage: number;
  summary: string;
  keywords: string[];
  updatedAt: number;
}

export type AgentMemoryCategory = 'progress' | 'weakness' | 'mastered' | 'preference' | 'note';

export interface AgentMemoryItem {
  id: string;
  notebookId: string;
  category: AgentMemoryCategory;
  content: string;
  sourceRef?: string;
  createdAt: number;
  updatedAt: number;
}
