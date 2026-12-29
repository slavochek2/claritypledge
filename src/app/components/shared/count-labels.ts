import { plural } from '@lingui/core/macro';

/** A number with its word: "1 story", "3 stories". */
export const countStories = (n: number) => plural(n, { one: '# story', other: '# stories' });
export const countPoints = (n: number) => plural(n, { one: '# point', other: '# points' });
export const countSteps = (n: number) => plural(n, { one: '# step', other: '# steps' });
export const countStars = (n: number) => plural(n, { one: '# star', other: '# stars' });
export const countVotes = (n: number) => plural(n, { one: '# vote', other: '# votes' });
export const countPeople = (n: number) => plural(n, { one: '# person', other: '# people' });
export const countResponses = (n: number) => plural(n, { one: '# response', other: '# responses' });
export const countTopics = (n: number) => plural(n, { one: '# topic', other: '# topics' });
