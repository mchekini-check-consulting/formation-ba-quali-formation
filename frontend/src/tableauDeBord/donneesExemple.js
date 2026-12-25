// SCRUM-280 : toutes les données d'exemple du tableau de bord (Prototype-tableau-de-bord), réunies ici pour être
// remplacées par les vraies données. SCRUM-281 : les taux de remplissage et de présence viennent du serveur
// (serviceTableauDeBord.js) ; SCRUM-282 : les actions à traiter aussi (actions.js) ; SCRUM-283 : la conformité Qualiopi
// aussi (BlocQualiopi.jsx). SCRUM-300 : le chiffre d'affaires et son graphique aussi (calculés à partir des factures).
// Reste ici le graphique du nombre de sessions.

// Sélecteur de période : il change les 3 cartes
export const PERIODES = [
  { code: 'mois', libelle: 'Ce mois-ci' },
  { code: 'dernier', libelle: 'Mois dernier' },
  { code: 'trois', libelle: '3 derniers mois' },
  { code: 'annee', libelle: 'Cette année' },
]
export const PERIODE_PAR_DEFAUT = 'mois'

// Les 3 cartes, toutes lues sur le serveur ; cle : chiffreAffaires (donnée chiffre_affaires), remplissage ou presence ;
// evolution : en % (chiffre d'affaires) ou en points (taux) ; vide : message sans donnée sur la période
export const CARTES = [
  { cle: 'chiffreAffaires', donnee: 'chiffre_affaires', titre: 'Chiffre d’affaires HT', unite: '€', icone: 'euro', couleur: '#0E4A5C',
    evolution: 'pourcentage', vide: 'Aucune facture sur la période', indisponible: 'Chiffre d’affaires indisponible pour le moment' },
  { cle: 'remplissage', titre: 'Taux de remplissage', unite: '%', icone: 'personnes', couleur: '#475569', evolution: 'points' },
  { cle: 'presence', titre: 'Taux de présence', unite: '%', icone: 'stylo', couleur: '#B7791F', evolution: 'points' },
]

// Graphique des 6 derniers mois : [mois, réalisé, prévu en plus sur le mois en cours (pointillés)] ; SCRUM-300 : les
// mois du chiffre d'affaires viennent du serveur, son maximum est calculé à partir d'eux
export const GRAPHIQUES = {
  ca: {
    bouton: 'Chiffre d’affaires',
    titre: 'Évolution du chiffre d’affaires',
    sousTitre: 'Montant HT facturé sur les 6 derniers mois · en pointillés : factures créées pas encore envoyées',
    enEuros: true,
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
