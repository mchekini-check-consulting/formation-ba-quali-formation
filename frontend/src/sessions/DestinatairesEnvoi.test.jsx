import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { etatDestinataire, etatQuestionnaire, groupesDestinataires } from './regleEnvoi'

// SCRUM-174 « Voir à qui un envoi est parti et ouvrir le document reçu » : GET …/destinataires/ et
// GET …/destinataires/<d>/documents/<n°> simulés (le backend ne sert que les envois du centre : critère 8, vérifié
// côté backend par test_destinataires_envoi.py)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: [],
  nombre_apprenants: 3, nombre_formateurs: 1, nombre_entreprises: 1, nombre_jours: 3,
}
const personne = (categorie, id, nom) => ({ categorie, id, nom, email: 'x@b.fr' })
const ENVOI = {
  id: 1, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE', statut: 'ENVOYE', depart: { date: '2026-12-02', heure: '09:00' },
  elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' },
    { type: 'FICHIER', reference: '4', nom: 'reglement.pdf' }, { type: 'QUESTIONNAIRE', reference: '7', nom: 'Satisfaction' }],
  destinataires: [personne('APPRENANT', 11, 'Sophie Leroy'), personne('APPRENANT', 12, 'Paul Durand'),
    personne('APPRENANT', 13, 'Thomas Petit'), personne('FORMATEUR', 1, 'Nadia Haddad'), personne('ENTREPRISE', 3, 'Atelier Leroy')],
}
const recu = (d) => ({
  etat: 'ENVOYE', envoye: { date: '2026-12-02', heure: '09:00' }, interlocuteur: '',
  documents: [{ numero: 1, nom: 'Convocation', importe: false }, { numero: 2, nom: 'reglement.pdf', importe: true }],
  questionnaires: [{ nom: 'Satisfaction', reponse: null, repondu: null }], ...d,
})
const DESTINATAIRES = {
  envoi: { id: 1, date: '2026-12-02', heure: '09:00', statut: 'ENVOYE', motif_non_envoi: '' },
  destinataires: [
    recu({ id: 101, categorie: 'APPRENANT', nom: 'Sophie Leroy', email: 'sophie@exemple.fr',
      questionnaires: [{ nom: 'Satisfaction', reponse: 31, repondu: { date: '2026-12-05', heure: '17:42' } }] }),
    recu({ id: 102, categorie: 'APPRENANT', nom: 'Paul Durand', email: 'paul@exemple.fr' }),
    recu({ id: 103, categorie: 'APPRENANT', nom: 'Thomas Petit', email: 'thomas@exemple.fr' }),
    recu({ id: 104, categorie: 'FORMATEUR', nom: 'Nadia Haddad', email: 'nadia@exemple.fr' }),
    recu({ id: 105, categorie: 'ENTREPRISE', nom: 'Atelier Leroy', email: 'rh@leroy.fr', interlocuteur: 'Marc Leroy' }),
  ],
}
// SCRUM-172 : réponse de Sophie Leroy, telle que vue, en lecture seule
const REPONSE = {
  organisme: 'Cap Compétences', formation: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05',
  nom: 'Satisfaction', destinataire: 'Sophie Leroy', recu: { date: '2026-12-05', heure: '17:42' }, reponses: { '0-0': 'Très bien' },
  questionnaire: { nom: 'Satisfaction', introduction: 'Merci de votre retour.', sections: [{ titre: '', questions: [{ type: 'texte_long', texte: 'Commentaire' }] }] },
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const fichier = (type) => ({ ok: true, status: 200, blob: async () => new Blob(['contenu'], { type }) })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-04T10:00:00+01:00') })
  URL.createObjectURL = vi.fn(() => 'blob:recu')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })

async function ouvrir({ destinataires = DESTINATAIRES, document = () => fichier('application/pdf') } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [ENVOI] })
    if (url.endsWith('/sessions/5/questionnaires/31/')) return ok(REPONSE)
    if (url.endsWith('/sessions/5/envois/1/destinataires/')) return typeof destinataires === 'function' ? destinataires() : ok(destinataires)
    const m = url.match(/\/destinataires\/(\d+)\/documents\/(\d+)$/)
    if (m) return document(Number(m[1]), Number(m[2]))
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  await screen.findByRole('region', { name: /Envois programmés/ })
}
async function fenetre(groupe) {
  fireEvent.click(screen.getByRole('button', { name: groupe }))
  const f = await screen.findByRole('dialog', { name: 'Destinataires' })
  return f
}
const ligne = (f, nom) => within(f).getByText(nom, { selector: 'b' }).closest('li')

describe('Règles de la fenêtre « Destinataires » (SCRUM-174)', () => {
  it('groupes cliquables, états et questionnaires', () => {
    expect(groupesDestinataires(ENVOI.destinataires).map((g) => g.libelle)).toEqual(['Entreprises (1)', 'Apprenants (3)', 'Formateurs (1)'])
    const envoi = { date: '2026-12-02', heure: '09:00', motif_non_envoi: 'Adresse e-mail du centre non renseignée dans Paramètres.' }
    expect(etatDestinataire({ etat: 'PROGRAMME' }, envoi)).toBe('Programmé le 02/12 à 09 h 00')
    expect(etatDestinataire({ etat: 'ENVOYE', envoye: { date: '2026-12-02', heure: '09:07' } }, envoi)).toBe('Envoyé le 02/12/2026 à 09 h 07')
    expect(etatDestinataire({ etat: 'ECHEC' }, envoi)).toBe('Échec : Adresse e-mail du centre non renseignée dans Paramètres.')
    expect(etatQuestionnaire({ repondu: { date: '2026-12-05', heure: '17:42' } })).toBe('Répondu le 05/12/2026 à 17 h 42')
    expect(etatQuestionnaire({ repondu: null })).toBe('En attente')
  })
})

describe('Fenêtre « Destinataires » (SCRUM-174)', () => {
  it('critères 1 et 2 : « Apprenants (3) » -> les 3 noms, leur type, date, heure et adresse ; rien d’un autre groupe', async () => {
    await ouvrir()
    expect(within(screen.getByRole('region', { name: /Envois programmés/ })).getByText(/Entreprises \(1\)/).closest('span').parentElement.textContent)
      .toBe('Entreprises (1) · Apprenants (3) · Formateurs (1)')
    const f = await fenetre('Apprenants (3)')
    expect(within(f).getByText('Apprenants · Convocation + reglement.pdf + Satisfaction · 02/12/2026 à 09:00')).toBeTruthy()
    expect(within(f).getAllByText(/^(Sophie Leroy|Paul Durand|Thomas Petit|Nadia Haddad|Atelier Leroy)$/, { selector: 'b' })
      .map((b) => b.textContent)).toEqual(['Sophie Leroy', 'Paul Durand', 'Thomas Petit'])
    const sophie = ligne(f, 'Sophie Leroy')
    expect(within(sophie).getByText('Apprenant')).toBeTruthy()
    expect(sophie.querySelector('.fdd-etat').textContent).toBe('Envoyé le 02/12/2026 à 09 h 00 · sophie@exemple.fr')
    fireEvent.click(within(f).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog', { name: 'Destinataires' })).toBeNull()
  })

  it('critère 6 : entreprise -> son nom et celui de l’interlocuteur ; formateur : son type', async () => {
    await ouvrir()
    const atelier = ligne(await fenetre('Entreprises (1)'), 'Atelier Leroy')
    expect(within(atelier).getByText('Entreprise')).toBeTruthy()
    expect(within(atelier).getByText('Interlocuteur : Marc Leroy')).toBeTruthy()
    expect(atelier.querySelector('.fdd-etat').textContent).toContain('rh@leroy.fr')
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    expect(within(ligne(await fenetre('Formateurs (1)'), 'Nadia Haddad')).getByText('Formateur')).toBeTruthy()
  })

  it('critère 3 : clic sur la convocation de Sophie Leroy -> le PDF reçu, à son nom, dans la fenêtre ; retour à la liste', async () => {
    await ouvrir()
    const f = await fenetre('Apprenants (3)')
    fireEvent.click(within(ligne(f, 'Sophie Leroy')).getByRole('button', { name: 'Convocation' }))
    const pdf = await within(f).findByTitle('Convocation reçu par Sophie Leroy')
    expect(pdf.getAttribute('src')).toBe('blob:recu')
    expect(fetch.mock.calls.some(([u]) => u.endsWith('/sessions/5/envois/1/destinataires/101/documents/1'))).toBe(true)
    fireEvent.click(within(f).getByRole('button', { name: '← Retour aux destinataires' }))
    expect(within(f).getByText('Paul Durand', { selector: 'b' })).toBeTruthy()
  })

  it('fichier importé : affiché tel quel (image) ou téléchargé (Word) ; erreur de lecture : message', async () => {
    const telecharges = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function clic() { telecharges.push(this.download) })
    let type = 'image/png'
    await ouvrir({ document: (d, n) => (d === 102 ? ok({ code: 'DOCUMENT_INTROUVABLE', detail: 'Document introuvable' }, 404) : fichier(n === 2 ? type : 'application/pdf')) })
    const f = await fenetre('Apprenants (3)')
    expect(within(ligne(f, 'Sophie Leroy')).getByText('(envoyé tel quel)')).toBeTruthy()
    fireEvent.click(within(ligne(f, 'Sophie Leroy')).getByRole('button', { name: 'reglement.pdf' }))
    expect((await within(f).findByRole('img', { name: 'reglement.pdf' })).getAttribute('src')).toBe('blob:recu')
    fireEvent.click(within(f).getByRole('button', { name: '← Retour aux destinataires' }))
    type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    fireEvent.click(within(ligne(f, 'Thomas Petit')).getByRole('button', { name: 'reglement.pdf' }))
    await waitFor(() => expect(telecharges).toEqual(['reglement.pdf']))
    expect(await within(f).findByText('Thomas Petit', { selector: 'b' })).toBeTruthy() // retour à la liste
    fireEvent.click(within(ligne(f, 'Paul Durand')).getByRole('button', { name: 'Convocation' }))
    expect(await within(f).findByText('Document introuvable')).toBeTruthy()
  })

  it('critère 7 : questionnaire « Répondu le … » ou « En attente » pour chaque destinataire', async () => {
    await ouvrir()
    const f = await fenetre('Apprenants (3)')
    expect(within(ligne(f, 'Sophie Leroy')).getByText('Répondu le 05/12/2026 à 17 h 42')).toBeTruthy()
    expect(within(ligne(f, 'Paul Durand')).getByText('En attente')).toBeTruthy()
  })

  it('« Répondu le … » ouvre la réponse en lecture seule dans la fenêtre ; « En attente » n’est pas cliquable', async () => {
    await ouvrir()
    const f = await fenetre('Apprenants (3)')
    expect(within(ligne(f, 'Paul Durand')).queryByRole('button', { name: 'En attente' })).toBeNull()
    fireEvent.click(within(ligne(f, 'Sophie Leroy')).getByRole('button', { name: 'Répondu le 05/12/2026 à 17 h 42' }))
    expect(await within(f).findByText('Merci de votre retour.')).toBeTruthy()
    expect(within(f).getByText('Satisfaction · Sophie Leroy · Répondu le 05/12/2026 à 17 h 42 · lecture seule')).toBeTruthy()
    expect(within(f).getByRole('textbox').value).toBe('Très bien')
    expect(within(f).getByRole('group', { name: 'Réponses (lecture seule)' }).disabled).toBe(true)
    fireEvent.click(within(f).getByRole('button', { name: '← Retour aux destinataires' }))
    expect(within(f).getByText('Sophie Leroy', { selector: 'b' })).toBeTruthy()
  })

  it('avant l’envoi : « Programmé le 02/12 à 09 h 00 », sans adresse ni document', async () => {
    const programme = { envoi: { ...DESTINATAIRES.envoi, statut: 'PROGRAMME' }, destinataires: DESTINATAIRES.destinataires.map((d) => ({
      ...d, etat: 'PROGRAMME', email: '', envoye: null, documents: [], questionnaires: [] })) }
    await ouvrir({ destinataires: programme })
    const sophie = ligne(await fenetre('Apprenants (3)'), 'Sophie Leroy')
    expect(sophie.querySelector('.fdd-etat').textContent).toBe('Programmé le 02/12 à 09 h 00')
    expect(within(sophie).queryAllByRole('button')).toHaveLength(0)
  })

  it('décision BA : envoi « Non envoyé » -> « Échec » et sa raison ; chargement impossible : message', async () => {
    const motif = 'Le serveur d’e-mails n’a pas accepté l’envoi.'
    const echec = { envoi: { ...DESTINATAIRES.envoi, statut: 'NON_ENVOYE', motif_non_envoi: motif },
      destinataires: DESTINATAIRES.destinataires.map((d) => ({ ...d, etat: 'ECHEC', email: '', envoye: null, documents: [], questionnaires: [] })) }
    await ouvrir({ destinataires: echec })
    expect(ligne(await fenetre('Apprenants (3)'), 'Paul Durand').querySelector('.fdd-echec').textContent).toBe(`Échec : ${motif}`)
    cleanup()
    await ouvrir({ destinataires: () => ok({ code: 'ENVOI_INTROUVABLE', detail: 'Envoi introuvable' }, 404) })
    expect(await within(await fenetre('Apprenants (3)')).findByText('Envoi introuvable')).toBeTruthy()
  })
})
