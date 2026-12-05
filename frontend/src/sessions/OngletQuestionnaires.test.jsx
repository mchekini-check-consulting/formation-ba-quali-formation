import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OngletQuestionnaires } from './OngletQuestionnaires'
import { choixDesFiltres, compteur, CRITERES_VIDES, filtreActif, filtrerLignes, nombreFiltres, texteRecu } from './regleQuestionnaires'

// SCRUM-172 « Consulter les réponses aux questionnaires d'une session » : onglet Questionnaires de la fiche session
// (GET /sessions/<id>/questionnaires/ et …/questionnaires/<réponse>/ simulés)
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const LEROY = { id: 7, nom: 'Atelier Leroy' }
const ligne = (l) => ({ reponse: null, categorie: 'APPRENANT', apprenant: null, formateur: null, entreprise: null,
  statut: 'EN_ATTENTE', recu: null, questionnaire: 'Satisfaction à chaud', ...l })
const LIGNES = [
  ligne({ id: '1-1', reponse: 31, nom: 'Sophie Leroy', apprenant: 1, entreprise: LEROY, statut: 'REPONDU', recu: { date: '2026-12-05', heure: '17:42' } }),
  ligne({ id: '4-1', reponse: 32, nom: 'Nadia Haddad', categorie: 'FORMATEUR', formateur: 4, statut: 'REPONDU', recu: { date: '2026-12-03', heure: '09:05' } }),
  ligne({ id: '2-1', nom: 'Paul Durand', apprenant: 2, entreprise: { id: 8, nom: 'Société Durand' } }),
  ligne({ id: '1-2', nom: 'Sophie Leroy', apprenant: 1, entreprise: LEROY, questionnaire: 'Évaluation à froid' }),
]
const LISTE = { lignes: LIGNES, reponses: 2, total: 4 }
const REPONSE = {
  organisme: 'Cap Compétences', formation: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-04',
  nom: 'Satisfaction à chaud', destinataire: 'Sophie Leroy', recu: { date: '2026-12-05', heure: '17:42' },
  questionnaire: { nom: 'Satisfaction à chaud', introduction: 'Merci de votre retour.', sections: [{ titre: 'Votre avis', questions: [
    { type: 'echelle_1_5', texte: 'Note globale', obligatoire: true },
    { type: 'texte_long', texte: 'Commentaire' },
  ] }] },
  reponses: { '0-0': 4, '0-1': 'Très bien' },
}
const json = (corps, status = 200) => Promise.resolve(new Response(JSON.stringify(corps), { status }))

function afficher(liste = LISTE) {
  const fetch = vi.fn((url) => (url.endsWith('/sessions/5/questionnaires/') ? json(liste)
    : url.endsWith('/sessions/5/questionnaires/31/') ? json(REPONSE) : json({ code: 'REPONSE_INTROUVABLE', detail: 'Réponse introuvable' }, 404)))
  vi.stubGlobal('fetch', fetch)
  render(<OngletQuestionnaires session={{ id: 5 }} />)
  return fetch
}
const lignes = async () => within(await screen.findByRole('list', { name: 'Questionnaires envoyés' })).getAllByRole('listitem')
const textes = async () => (await lignes()).map((l) => l.textContent)
const filtrer = (nom, valeur) => fireEvent.change(screen.getByRole('combobox', { name: `Filtrer par ${nom}` }), { target: { value: valeur } })

describe('Onglet Questionnaires (SCRUM-172)', () => {
  it('critère 1 : une ligne par questionnaire reçu, « Répondu » avec la date ou « En attente », compteur', async () => {
    afficher()
    expect(await textes()).toEqual([
      'Satisfaction à chaud · Sophie Leroy · reçu le 05/12/2026 à 17 h 42Répondu',
      'Satisfaction à chaud · Nadia Haddad · reçu le 03/12/2026 à 09 h 05Répondu',
      'Satisfaction à chaud · Paul DurandEn attente',
      'Évaluation à froid · Sophie LeroyEn attente',
    ])
    expect(screen.getByRole('status').textContent).toBe('2 réponses sur 4')
  })

  it('critères 2 et 4 : une ligne « Répondu » ouvre le questionnaire tel que vu, non modifiable ; « En attente » n’est pas cliquable', async () => {
    const fetch = afficher()
    const [sophie, , paul] = await lignes()
    expect(within(paul).queryByRole('button')).toBeNull()
    fireEvent.click(within(sophie).getByRole('button'))
    const fenetre = await screen.findByRole('dialog', { name: 'Satisfaction à chaud' })
    expect(await within(fenetre).findByText('Merci de votre retour.')).toBeTruthy()
    expect(within(fenetre).getByText('Sophie Leroy · reçu le 05/12/2026 à 17 h 42 · lecture seule')).toBeTruthy()
    expect(within(fenetre).getByText('Cap Compétences')).toBeTruthy()
    const note = within(fenetre).getAllByRole('radio')
    expect(note.map((r) => r.checked)).toEqual([false, false, false, true, false])
    const commentaire = within(fenetre).getByRole('textbox')
    expect(commentaire.value).toBe('Très bien')
    expect(within(fenetre).getByRole('group', { name: 'Réponses (lecture seule)' }).disabled).toBe(true)
    expect(within(fenetre).queryByRole('button', { name: /Envoyer/ })).toBeNull()
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/sessions/5/questionnaires/31/'))).toBe(true)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('critère 3 : « Apprenant : Sophie Leroy » et « Statut : Répondu » -> seules ses réponses reçues', async () => {
    afficher()
    await lignes()
    fireEvent.click(screen.getByRole('button', { name: /Filtrer/ }))
    filtrer('apprenant', '1')
    expect(await textes()).toHaveLength(2)
    filtrer('statut', 'REPONDU')
    expect(await textes()).toEqual(['Satisfaction à chaud · Sophie Leroy · reçu le 05/12/2026 à 17 h 42Répondu'])
    expect(screen.getByRole('status').textContent).toBe('2 réponses sur 4') // compteur : toute la session
    expect(screen.getByLabelText('2 filtres appliqués')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Effacer les filtres' }))
    expect(await textes()).toHaveLength(4)
  })

  it('recherche par nom, entreprise (et ses salariés), questionnaire ; aucun résultat', async () => {
    afficher()
    await lignes()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher par nom' }), { target: { value: 'durand' } })
    expect(await textes()).toEqual(['Satisfaction à chaud · Paul DurandEn attente'])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /Filtrer/ }))
    filtrer('entreprise', '7')
    expect((await textes()).every((t) => t.includes('Sophie Leroy'))).toBe(true)
    filtrer('questionnaire', 'Satisfaction à chaud')
    filtrer('formateur', '4')
    expect(await screen.findByText('Aucun questionnaire ne correspond à votre recherche.')).toBeTruthy()
  })

  it('sans questionnaire envoyé : message, ni compteur ni filtres', async () => {
    afficher({ lignes: [], reponses: 0, total: 0 })
    expect(await screen.findByText('Aucun questionnaire envoyé pour cette session.')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('button', { name: /Filtrer/ })).toBeNull()
  })

  it('erreur de chargement de la liste ou d’une réponse : message', async () => {
    vi.stubGlobal('fetch', vi.fn(() => json({ code: 'SESSION_INTROUVABLE', detail: 'Session introuvable' }, 404)))
    render(<OngletQuestionnaires session={{ id: 5 }} />)
    await waitFor(() => expect(screen.queryByText('Chargement des questionnaires…')).toBeNull())
    cleanup()
    afficher({ ...LISTE, lignes: [{ ...LIGNES[0], reponse: 99 }] })
    fireEvent.click(within((await lignes())[0]).getByRole('button'))
    const fenetre = await screen.findByRole('dialog')
    await waitFor(() => expect(within(fenetre).queryByText('Chargement du questionnaire…')).toBeNull())
  })
})

describe('Règles de l’onglet Questionnaires (SCRUM-172)', () => {
  it('compteur, texte de réception, choix des filtres', () => {
    expect([compteur({ reponses: 0, total: 3 }), compteur({ reponses: 1, total: 3 }), compteur({ reponses: 2, total: 3 })])
      .toEqual(['0 réponse sur 3', '1 réponse sur 3', '2 réponses sur 3'])
    expect(texteRecu({ date: '2026-12-05', heure: '17:42' })).toBe('reçu le 05/12/2026 à 17 h 42')
    expect(choixDesFiltres(LIGNES)).toEqual({
      questionnaires: ['Évaluation à froid', 'Satisfaction à chaud'],
      apprenants: [{ id: '2', nom: 'Paul Durand' }, { id: '1', nom: 'Sophie Leroy' }],
      formateurs: [{ id: '4', nom: 'Nadia Haddad' }],
      entreprises: [{ id: '7', nom: 'Atelier Leroy' }, { id: '8', nom: 'Société Durand' }],
    })
  })

  it('date de réception : du … au …, « En attente » exclues', () => {
    const noms = (c) => filtrerLignes(LIGNES, { ...CRITERES_VIDES, ...c }).map((l) => l.nom)
    expect(noms({ du: '2026-12-04' })).toEqual(['Sophie Leroy'])
    expect(noms({ au: '2026-12-04' })).toEqual(['Nadia Haddad'])
    expect(noms({ du: '2026-12-01', au: '2026-12-31' })).toEqual(['Sophie Leroy', 'Nadia Haddad'])
    expect(nombreFiltres({ ...CRITERES_VIDES, du: '2026-12-01', au: '2026-12-31', statut: 'REPONDU' })).toBe(2)
    expect([filtreActif(CRITERES_VIDES), filtreActif({ ...CRITERES_VIDES, recherche: ' x ' })]).toEqual([false, true])
  })
})
