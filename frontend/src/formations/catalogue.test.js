import { describe, expect, it } from 'vitest'
import { controlesObjectifs, hasProg, isPub, lettre, manquesObjectifs, manquesReconnaissance, missingTiles, modaliteSequence, nettoyerReconnaissance, objectifsSequence, objList, sousTitreReconnaissance, texteReconnaissance, TILES, tileDone } from './catalogue'
import { seed } from './demo'

const tuile = (id) => TILES.find((t) => t.id === id)
const exemple = (titre) => seed().find((f) => f.title.startsWith(titre))

describe('catalogue des blocs Qualiopi', () => {
  it('compte 13 blocs répartis en 3 parties (RG07)', () => {
    expect(TILES).toHaveLength(13)
    expect(new Set(TILES.map((t) => t.sec))).toEqual(new Set([0, 1, 2]))
  })

  it('un bloc est complet quand toutes ses questions ont une réponse (RG08)', () => {
    const t = tuile('tarif')
    expect(tileDone(t, { tarif: '1 200', unite: 'Par apprenant', taxe: 'HT', financements: ['OPCO'] }, {})).toBe(true)
    expect(tileDone(t, { tarif: '1 200', unite: 'Par apprenant', taxe: 'HT', financements: [] }, {})).toBe(false)
  })

  it('Indicateurs de résultats : une des deux réponses suffit (RG09)', () => {
    const t = tuile('resultats')
    expect(tileDone(t, { resultats_plan: 'Questionnaire à chaud' }, {})).toBe(true)
    expect(tileDone(t, { resultats_mesures: '4,6/5' }, {})).toBe(true)
    expect(tileDone(t, {}, {})).toBe(false)
  })

  it('l’assistance à distance n’est demandée que hors présentiel (RG10)', () => {
    const t = tuile('intervenants'), v = { formateurs: ['Sarah Benali — Business Analyst senior'] }
    expect(tileDone(t, v, { modalite: 'Présentiel' })).toBe(true)
    expect(tileDone(t, v, { modalite: 'Mixte' })).toBe(false)
    expect(tileDone(t, { ...v, assistance_dist: 'support@centre.fr' }, { modalite: 'Distanciel' })).toBe(true)
  })

  it('le bloc Programme exige au moins une séquence complète (RG16, RG18)', () => {
    const t = tuile('programme')
    const seq = { seq: 'Intro', contenu: 'Notions', duree: '3', modalite: 'Présentiel', activites: 'Exposé' } // objectifs facultatifs (RG-110-6)
    expect(tileDone(t, { modules: [] }, {})).toBe(false)
    expect(tileDone(t, { modules: [seq] }, {})).toBe(true)
    expect(tileDone(t, { modules: [seq, { ...seq, activites: '' }] }, {})).toBe(false)
  })

  it('les objectifs proposés aux séquences viennent du bloc Objectifs (RG19)', () => {
    expect(objList({ objectifs: 'fixer des objectifs ; déléguer une tâche.\nconduire un entretien' })).toEqual(['Fixer des objectifs', 'Déléguer une tâche', 'Conduire un entretien'])
  })

  it('SCRUM-110 : objectifs en liste, lettres après Z, bloc complet dès 1 objectif (RG-110-2, RG-110-9)', () => {
    expect(objList({ objectifs: [' Rédiger ', '', 'Prioriser'] })).toEqual(['Rédiger', 'Prioriser'])
    expect([0, 1, 25, 26, 27, 52].map(lettre)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'BA'])
    expect(tileDone(tuile('objectifs'), { objectifs: [] }, {})).toBe(false)
    expect(tileDone(tuile('objectifs'), { objectifs: ['Rédiger'] }, {})).toBe(true)
    expect(tileDone(tuile('objectifs'), { objectifs: 'Ancien texte' }, {})).toBe(true)
  })

  it('SCRUM-110 : objectifs d’une séquence cochés, ou repris de l’ancien « Objectif visé »', () => {
    const objs = ['Fixer des objectifs', 'Déléguer']
    expect(objectifsSequence({ objectifs: ['déléguer', 'Fixer  des objectifs'] }, objs)).toEqual([0, 1])
    expect(objectifsSequence({ objectifs: [] , objectif: 'Déléguer' }, objs)).toEqual([])
    expect(objectifsSequence({ objectif: 'déléguer.' }, objs)).toEqual([1])
    expect(objectifsSequence({ objectif: 'Autre' }, objs)).toEqual([])
    expect(objectifsSequence({}, objs)).toEqual([])
  })

  it('SCRUM-110 : contrôles du programme et lignes de la pop-up « Valider » (RG-110-7, RG-110-8)', () => {
    const v = { objectifs: ['A faire', 'B faire', 'C faire'], modules: [{ objectifs: ['A faire'] }, { objectifs: [] }] }
    expect(controlesObjectifs(v)).toEqual({ aucunObjectif: false, objectifsSansSequence: ['B', 'C'], sequencesSansObjectif: [2] })
    expect(manquesObjectifs(v).map((x) => x.texte)).toEqual(['L’objectif B n’est travaillé dans aucune séquence', 'L’objectif C n’est travaillé dans aucune séquence', 'La séquence 2 n’est reliée à aucun objectif'])
    // Sans séquence : pas de ligne par objectif ; sans objectif : pas de ligne par séquence
    expect(manquesObjectifs({ objectifs: ['A faire'] })).toEqual([])
    expect(manquesObjectifs({ modules: [{}] })).toEqual([{ cible: 'objectifs', texte: 'Aucun objectif pédagogique saisi' }])
  })

  it('la modalité d’une nouvelle séquence suit celle de la formation (RG20)', () => {
    expect(modaliteSequence('Distanciel')).toBe('Distanciel synchrone (classe virtuelle)')
    expect(modaliteSequence('Présentiel')).toBe('Présentiel')
  })

  it('calcule les blocs manquants des formations d’exemple', () => {
    expect(missingTiles(exemple('Business Analyst'))).toHaveLength(0)
    expect(missingTiles(exemple("Management d'équipe — niveau 2")).map((t) => t.id)).toEqual(['methodes', 'acces', 'positionnement', 'evaluation'])
  })

  it('une formation brouillon n’est jamais « publiée » (RG24)', () => {
    expect(isPub({ statut: 'brouillon', pub: 'publiee' })).toBe(false)
    expect(isPub({ statut: 'incomplete', pub: 'publiee' })).toBe(true)
  })

  it('détecte l’absence de programme (RG32)', () => {
    expect(hasProg(exemple('Sauveteur'))).toBe(false)
    expect(hasProg(exemple('Excel'))).toBe(true)
  })
})

// SCRUM-296 : mêmes règles que blocs.py et documents_session.py (test_reconnaissance.py)
describe('Reconnaissance et document remis', () => {
  const t = tuile('suivi'), presentiel = { modalite: 'Présentiel' }, mixte = { modalite: 'Mixte' }
  const base = { reconnaissance: 'ATTESTATION', nature_action: 'Action de formation', document: 'Attestation de réalisation' }
  const rncp = { ...base, reconnaissance: 'RNCP', reconnaissance_code: 'RNCP35123', certificateur: 'Ministère du Travail' }

  it('titre et questions dans l’ordre de RG1', () => {
    expect(t.title).toBe('Reconnaissance et document remis')
    expect(t.q.map((q) => q.k)).toEqual(['reconnaissance', 'reconnaissance_code', 'certificateur', 'reconnaissance_autre', 'nature_action', 'part_distance', 'document'])
  })

  it('complet selon les questions visibles (RG2 à RG6)', () => {
    expect(tileDone(t, base, presentiel)).toBe(true)
    expect(tileDone(t, base, mixte)).toBe(false)
    expect(tileDone(t, { ...base, part_distance: '40 %' }, mixte)).toBe(true)
    for (const type of ['RNCP', 'RS', 'BLOC']) {
      expect(tileDone(t, { ...rncp, reconnaissance: type }, presentiel)).toBe(true)
      expect(tileDone(t, { ...rncp, reconnaissance: type, certificateur: '' }, presentiel)).toBe(false)
    }
    expect(tileDone(t, { ...base, reconnaissance: 'AUTRE' }, presentiel)).toBe(false)
    expect(sousTitreReconnaissance(rncp, presentiel)).toBe('Certification enregistrée au RNCP')
    expect(sousTitreReconnaissance({ ...rncp, reconnaissance_code: '' }, presentiel)).toBe('À compléter')
  })

  it('détail de la pop-up « Valider » (RG8)', () => {
    expect(manquesReconnaissance({}, mixte)).toEqual(['Type de reconnaissance non renseigné', "Nature de l'action non renseignée", 'Part à distance non renseignée'])
    expect(manquesReconnaissance({ ...base, reconnaissance: 'RS' }, presentiel)).toEqual(['Code de la fiche (RNCP / RS) non renseigné', 'Certificateur non renseigné'])
    expect(manquesReconnaissance({ ...base, reconnaissance: 'AUTRE' }, presentiel)).toEqual(['Type de reconnaissance « Autre » à préciser'])
    expect(manquesReconnaissance({ ...rncp, document: '' }, presentiel)).toEqual([])
  })

  it('vide les réponses qui ne servent plus (RG3, RG5)', () => {
    const v = { ...rncp, reconnaissance: 'AUTRE', reconnaissance_autre: 'Interne', part_distance: '3 h' }
    expect(nettoyerReconnaissance(v, presentiel)).toEqual({ ...base, reconnaissance: 'AUTRE', reconnaissance_autre: 'Interne' })
    expect(nettoyerReconnaissance(base, presentiel)).toBe(base)
  })

  it('« Certification visée » des documents (RG10)', () => {
    expect(texteReconnaissance(rncp)).toBe('Certification enregistrée au RNCP – RNCP35123, certificateur : Ministère du Travail')
    expect(texteReconnaissance({ reconnaissance: 'BLOC', reconnaissance_code: 'RNCP1BC01' })).toBe('Bloc de compétences – RNCP1BC01')
    expect(texteReconnaissance({ reconnaissance: 'CQP' })).toBe('Certificat de qualification professionnelle (CQP)')
    expect(texteReconnaissance({ reconnaissance: 'AUTRE', reconnaissance_autre: ' Certificat interne ' })).toBe('Certificat interne')
    expect(texteReconnaissance({ reconnaissance: 'AUTRE' })).toBe('')
    expect(texteReconnaissance({})).toBe('')
  })
})
