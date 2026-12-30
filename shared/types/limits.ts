

export const BUILD_HEADER = 'x-webchat-build';

export const UPLOADS_PER_MONTH = 1800;
export const STORED_BYTES = 900 * 1024 * 1024;

export const LIMITS = {
  messageLength: 4000,
  quoteLength: 160,
  ciphertextLength: 43_712,
  groupTitleLength: 60,
  projectNameLength: 60,
  channelNameLength: 40,
  addMembersAtOnce: 20,
  displayNameLength: 40,
  pullTitleLength: 256,
  pullPeople: 10,
  reposPerProject: 10,
  pageSize: 50,
  longPageSize: 200,
  docTitleLength: 120,
  docSectionLength: 10_000,
  docCiphertextLength: 87_403,
  docSectionsAtOnce: 20,
  docHistory: 100,
  fileBytes: 10 * 1024 * 1024,
  photoPixels: 1600,
  fileNameLength: 200,
  photoNameLength: 170,
  previewLength: 600,
  fileDays: 7,
  uploadsPerMonth: UPLOADS_PER_MONTH,
  storedBytes: STORED_BYTES,
  uploadsPerPerson: UPLOADS_PER_MONTH / 4,
  storedBytesPerPerson: STORED_BYTES / 4,
} as const;

export const SILENT_MS = 60_000;

/** A browser does not say how far an upload is, so its limit grows with its size, down to 64 kbit/s. */
export const uploadMs = (bytes: number) => SILENT_MS + bytes / 8;
