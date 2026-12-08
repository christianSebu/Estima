// Types de bien et d'état, autrefois générés par Prisma : mêmes valeurs,
// utilisables comme valeurs (PropertyType.APPARTEMENT) et comme types.
export const PropertyType = { APPARTEMENT: "APPARTEMENT", MAISON: "MAISON" } as const;
export type PropertyType = (typeof PropertyType)[keyof typeof PropertyType];

export const PropertyCondition = { NEUF: "NEUF", BON_ETAT: "BON_ETAT", A_RENOVER: "A_RENOVER" } as const;
export type PropertyCondition = (typeof PropertyCondition)[keyof typeof PropertyCondition];
