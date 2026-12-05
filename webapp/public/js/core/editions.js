/** The independent web release loads the owner's programme from its same-origin API. */
export const DEFAULT_EDITION = 'independent';
export const FALLBACK_EDITION = DEFAULT_EDITION;
export const EDITIONS = {
  independent: {
    id: DEFAULT_EDITION, label: 'Local programme', dataPath: 'api/v1/program.json',
    bundled: true, synthetic: false, sessionLinks: false, demo: { day: 0, time: '10:00' },
  },
};
export const editionOf = (id) => EDITIONS[id] || null;
export const bundledEditions = () => Object.values(EDITIONS);
