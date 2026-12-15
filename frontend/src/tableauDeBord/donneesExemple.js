// SCRUM-280 : toutes les données d'exemple du tableau de bord (Prototype-tableau-de-bord), réunies ici pour être
// remplacées par les vraies données : chiffres des cartes et graphique (SCRUM-281), Qualiopi et actions (SCRUM-282).

// Sélecteur de période : il ne change que les 3 cartes. valeurs = [chiffre d'affaires €, remplissage %, présence %] ;
// precedentes = mêmes chiffres sur la période de comparaison (calcul de l'évolution)
export const PERIODES = [
  { code: 'mois', libelle: 'Ce mois-ci', valeurs: [18450, 76, 94], precedentes: [15200, 72, 91] },
  { code: 'dernier', libelle: 'Mois dernier', valeurs: [15200, 72, 91], precedentes: [16800, 68, 89] },
  { code: 'trois', libelle: '3 derniers mois', valeurs: [49800, 74, 92], precedentes: [42100, 70, 88] },
  { code: 'annee', libelle: 'Cette année', valeurs: [182400, 73, 90], precedentes: [151000, 70, 87] },
]
export const PERIODE_PAR_DEFAUT = 'mois'

// Les 3 cartes, dans l'ordre des valeurs ; evolution : en % (chiffre d'affaires) ou en points (taux)
export const CARTES = [
  { titre: 'Chiffre d’affaires estimé', unite: '€', icone: 'euro', couleur: '#0E4A5C', evolution: 'pourcentage' },
  { titre: 'Taux de remplissage', unite: '%', icone: 'personnes', couleur: '#475569', evolution: 'points' },
  { titre: 'Taux de présence', unite: '%', icone: 'stylo', couleur: '#B7791F', evolution: 'points' },
]

// Graphique des 6 derniers mois : [mois, réalisé, prévu en plus sur le mois en cours (pointillés)]
export const GRAPHIQUES = {
  ca: {
    bouton: 'Chiffre d’affaires',
    titre: 'Évolution du chiffre d’affaires estimé',
    sousTitre: 'Montant estimé sur les 6 derniers mois · en pointillés : montant prévu',
    maximum: 32000,
    enEuros: true,
    mois: [['Juil.', 9800, 0], ['Août', 7200, 0], ['Sept.', 14600, 0], ['Oct.', 19900, 0], ['Nov.', 15200, 0], ['Déc.', 18450, 12600]],
  },
  sessions: {
    bouton: 'Nombre de sessions',
    titre: 'Évolution du nombre de sessions',
    sousTitre: 'Sessions réalisées sur les 6 derniers mois · en pointillés : sessions prévues',
    maximum: 12,
    enEuros: false,
    mois: [['Juil.', 3, 0], ['Août', 5, 0], ['Sept.', 6, 0], ['Oct.', 8, 0], ['Nov.', 7, 0], ['Déc.', 4, 5]],
  },
}

// Encadré « Conformité Qualiopi »
export const QUALIOPI = {
  pourcentage: 75,
  etat: 'En bonne voie',
  valides: 24,
  total: 32,
  aCompleter: 8,
  formationsIncompletes: 4,
}

// « Actions à traiter », dans l'ordre d'affichage (les envois en échec d'abord, ligne surlignée)
export const ACTIONS = [
  { code: 'envois-echec', nombre: 2, titre: 'Envois en échec', detail: 'Adresse e-mail à vérifier', bouton: 'Corriger', icone: 'enveloppe', couleur: '#B42318', fond: '#FEF3F2', urgent: true },
  { code: 'documents-manquants', nombre: 3, titre: 'Documents manquants', detail: 'À joindre avant l’envoi', bouton: 'Ajouter', icone: 'document', couleur: '#B7791F', fond: '#FDF6E7' },
  { code: 'envoi-retard', nombre: 1, titre: 'Envoi en retard', detail: 'Date conseillée dépassée', bouton: 'Voir', icone: 'calendrier', couleur: '#0E4A5C', fond: '#EEF6F8' },
  { code: 'signatures-attente', nombre: 2, titre: 'Signatures en attente', detail: 'Conventions non signées', bouton: 'Relancer', icone: 'stylo', couleur: '#475569', fond: '#F1F5F9' },
  { code: 'emargement-cloturer', nombre: 1, titre: 'Émargement à clôturer', detail: 'Session terminée, à fermer', bouton: 'Clôturer', icone: 'coche', couleur: '#0E4A5C', fond: '#EEF6F8' },
]
