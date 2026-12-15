// SCRUM-280 : toutes les données d'exemple du tableau de bord (Prototype-tableau-de-bord), réunies ici pour être
// remplacées par les vraies données. SCRUM-281 : les taux de remplissage et de présence viennent du serveur
// (serviceTableauDeBord.js) ; restent ici le chiffre d'affaires, le graphique, Qualiopi et les actions (SCRUM-282).

// Sélecteur de période : il change les 3 cartes. Chiffre d'affaires d'exemple (€) : [valeur, période de comparaison]
export const PERIODES = [
  { code: 'mois', libelle: 'Ce mois-ci', chiffreAffaires: [18450, 15200] },
  { code: 'dernier', libelle: 'Mois dernier', chiffreAffaires: [15200, 16800] },
  { code: 'trois', libelle: '3 derniers mois', chiffreAffaires: [49800, 42100] },
  { code: 'annee', libelle: 'Cette année', chiffreAffaires: [182400, 151000] },
]
export const PERIODE_PAR_DEFAUT = 'mois'

// Les 3 cartes ; cle : chiffreAffaires (exemple ci-dessus), remplissage ou presence (serveur) ; evolution : en %
// (chiffre d'affaires) ou en points (taux)
export const CARTES = [
  { cle: 'chiffreAffaires', titre: 'Chiffre d’affaires estimé', unite: '€', icone: 'euro', couleur: '#0E4A5C', evolution: 'pourcentage' },
  { cle: 'remplissage', titre: 'Taux de remplissage', unite: '%', icone: 'personnes', couleur: '#475569', evolution: 'points' },
  { cle: 'presence', titre: 'Taux de présence', unite: '%', icone: 'stylo', couleur: '#B7791F', evolution: 'points' },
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
