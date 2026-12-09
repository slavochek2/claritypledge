/** The sentences chat-media answers with. Daily-limit and format sentences are the contract's verbatim strings. */
export const ERR = {
  unauthorized: 'Unauthorized',
  invalidBody: 'Invalid request body',
  invalidMode: 'Invalid mode',
  invalidId: 'Invalid id',
  invalidItems: 'Invalid items',
  notMember: 'Not a member of this conversation',
  notYours: 'That upload is not available',
  unsupported: 'Photos are not available in this chat',
  notFound: 'Upload not found',
  badImage: "This photo's format isn't supported on this device. Try a JPEG or PNG.",
  tooLarge: 'That photo is too large',
  tooMany: 'You can send up to 10 photos at a time.',
  dailyLimit: "You've shared a lot of photos today. Try again tomorrow.",
  uploadExpired: 'This photo upload expired. Please choose the photo again.',
  rate: 'Too many photos, try again in a minute',
  internal: 'Service temporarily unavailable',
} as const;
