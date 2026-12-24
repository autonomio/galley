/**
 * The suffix of an entry a part states only in part, such as '21:2~partial', in the marks of a printed part
 * (prisma.ts, prismaPart): the entry is then at most partial. It lives apart from prisma.ts because the modules that
 * mark their parts with it (literature.ts, studies.ts) and prisma.ts import one another: from a module without imports
 * it is defined before any of them builds its marks, whichever of them is loaded first.
 */
export const PARTLY = '~partial'
