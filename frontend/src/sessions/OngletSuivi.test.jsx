import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { envoisSuivis, etatSuivi, iconeEnvoi, nomsEnvoi, typesEnvoi } from './regleSuivi'

// SCRUM-285 « Suivre tous les envois de la session » (maquettes 285_1 et 285_2) : backend simulé
const FICHE = {
  id: 5, formation_intitule: 'Excel – Perfectionnement', date_debut: '2027-01-25', date_fin: '2027-01-26', modalite: 'PRESENTIEL',
  lieu: 'Lyon', lien_classe_virtuelle: '', duree_heures: 14, nombre_places: 8, formateurs: [], entreprises: [],
  nombre_apprenants: 2, nombre_formateurs: 0, nombre_entreprises: 0, nombre_jours: 2, statut: 'PREVUE', date_annulation: null,
}
const APPRENANTS = [{ categorie: 'APPRENANT', id: 1, nom: 'Lucie Bernard', email: 'lucie@exemple.fr' },
  { categorie: 'APPRENANT', id: 2, nom: 'Marc Petit', email: 'marc@exemple.fr' }]
const DURAND = [{ categorie: 'ENTREPRISE', id: 7, nom: 'DURAND', email: 'rh@durand.fr' }]
const envoi = (id, date, elements, extra = {}) => ({
  id, date, heure: '09:00', mode: 'AUTOMATIQUE', statut: 'PROGRAMME', depart: null, echecs: 0, motif_blocage: '',
  code_plan: '', nom_plan: '', attente: '', elements, destinataires: APPRENANTS, ...extra,
})
const DOC = (nom) => ({ type: 'DOCUMENT', reference: nom.toUpperCase(), nom })
const QUESTIONNAIRE = (nom) => ({ type: 'QUESTIONNAIRE', reference: nom, nom })
const QUIZ = (nom) => ({ type: 'QUESTIONNAIRE', reference: nom, nom, quiz: true })
const ENVOIS = [
  envoi(1, '2026-12-08', [DOC('Programme de la formation')], { statut: 'ENVOYE', mode: 'RAPPEL', depart: { date: '2026-12-08', heure: '10:00' } }),
  envoi(2, '2026-12-10', [QUIZ('Quiz recette 277')], { statut: 'ENVOYE', depart: { date: '2026-12-10', heure: '14:00' } }),
  envoi(3, '2027-01-04', [DOC('Convention de formation')], { statut: 'NON_ENVOYE', destinataires: DURAND }),
  envoi(4, '2027-01-11', [QUESTIONNAIRE('Analyse du besoin')]),
  envoi(5, '2027-01-26', [QUIZ('Quiz sans correction')], { heure: '16:00' }),
  envoi(6, '2027-01-27', [DOC('Certificat de réalisation'), QUESTIONNAIRE('Satisfaction à chaud')], { heure: '17:30' }), // mixte existant
  envoi(7, '2027-01-28', [DOC('Attestation de fin de formation')], { motif_blocage: 'Demi-journées non clôturées' }),
  envoi(8, '2027-04-26', [], { code_plan: 'SATISFACTION_FROID', nom_plan: 'Satisfaction à froid', attente: 'QUESTIONNAIRE' }),
]
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirOnglet({ fiche = FICHE, envois = ENVOIS } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(fiche)
    if (url.endsWith('/sessions/5/envois/')) return envois ? ok({ envois }) : ok({ code: 'ERREUR', detail: 'Erreur' }, 500)
    if (url.endsWith('/envois/6/destinataires/')) {
      return ok({ envoi: envois[5], destinataires: APPRENANTS.map((d) => ({ ...d, interlocuteur: '', etat: 'PROGRAMME', envoye: null, motif: '', documents: [], questionnaires: [] })) })
    }
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Suivi des envois' }))
  if (envois?.length) await screen.findByRole('region', { name: /^Suivi des envois ·/ })
}
const lignes = (partie) => within(screen.getByRole('region', { name: partie })).getAllByRole('listitem')
  .filter((li) => li.classList.contains('su-ligne'))
const resume = (li) => [
  [...li.querySelectorAll('.su-nom')].map((n) => n.textContent).join(' + '),
  [...li.querySelectorAll('.su-type')].map((t) => t.textContent).join(' + '),
  li.querySelector('.su-etat').textContent,
]

describe('onglet « Suivi des envois » (SCRUM-285)', () => {
  it('CA1 : tous les envois, triés par date dans avant / pendant / après, avec leur type et leur état', async () => {
    await ouvrirOnglet()
    expect(screen.getByText('Consultation seule. Cliquez sur un envoi pour voir ses destinataires.')).toBeTruthy()
    expect(lignes(/Avant la formation/).map(resume)).toEqual([
      ['Programme de la formation', 'Document', 'Envoyé'],
      ['Quiz recette 277', 'Quiz', 'Envoyé'],
      ['Convention de formation', 'Document', 'En échec'],
      ['Analyse du besoin', 'Questionnaire', 'Programmé'],
    ])
    expect(lignes(/Pendant la formation/).map(resume)).toEqual([['Quiz sans correction', 'Quiz', 'Programmé']])
    expect(lignes(/Après la formation/).map(resume)).toEqual([
      ['Certificat de réalisation + Satisfaction à chaud', 'Document + Questionnaire', 'Programmé'],
      ['Attestation de fin de formation', 'Document', 'Bloqué'],
      ['Satisfaction à froid', 'Questionnaire', 'Bloqué'],
    ])
    const premiere = lignes(/Avant la formation/)[0]
    expect(within(premiere).getByText('Manuellement')).toBeTruthy()
    expect(within(lignes(/Avant la formation/)[2]).getByText('Automatiquement')).toBeTruthy()
    expect(within(premiere).getByText('08/12/2026')).toBeTruthy()
    expect(within(lignes(/Avant la formation/)[2]).getByRole('button', { name: 'Entreprises (1)' })).toBeTruthy()
  })

  it('CA2 : un clic sur un envoi ouvre la fenêtre « Destinataires », en lecture seule', async () => {
    await ouvrirOnglet()
    fireEvent.click(screen.getByRole('button', { name: 'Destinataires de l’envoi : Certificat de réalisation, Satisfaction à chaud' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Destinataires' })
    expect(within(fenetre).getByText(/Tous les destinataires · Certificat de réalisation/)).toBeTruthy()
    expect(await within(fenetre).findByText('Lucie Bernard')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog', { name: 'Destinataires' })).toBeNull()
  })

  it('CA3 : aucun bouton d’envoi, de modification, de suppression ni d’ajout', async () => {
    await ouvrirOnglet()
    const panneau = screen.getByRole('tabpanel')
    for (const nom of [/^Envoyer/, /^Modifier l’envoi/, /^Supprimer/, /^\+ Ajouter/, /Choisir un questionnaire/, /Choisir le plan/]) {
      expect(within(panneau).queryByRole('button', { name: nom })).toBeNull()
    }
  })

  it('CA4 : session annulée : tous ses envois visibles ; ceux qui n’étaient pas partis « Annulé », les envoyés le restent', async () => {
    const annules = ENVOIS.map((e) => (e.statut === 'ENVOYE' ? e : { ...e, statut: 'ANNULE' }))
    const mail = envoi(9, '2026-12-15', [], { statut: 'ENVOYE', nom_plan: 'Annulation de la session', annulation_session: true })
    await ouvrirOnglet({ fiche: { ...FICHE, statut: 'ANNULEE', date_annulation: '2026-12-15' }, envois: [...annules, mail] })
    expect(screen.getByText(/^Session annulée : tous ses envois restent visibles/)).toBeTruthy()
    const etats = [/Avant/, /Pendant/, /Après/].flatMap((p) => lignes(p).map((li) => li.querySelector('.su-etat').textContent))
    expect(etats).toEqual(['Envoyé', 'Envoyé', 'Envoyé', 'Annulé', 'Annulé', 'Annulé', 'Annulé', 'Annulé', 'Annulé'])
    // e-mail d'annulation envoyé : à sa date, étiquette « E-mail » (décision BA)
    expect(resume(lignes(/Avant la formation/)[2])).toEqual(['Annulation de la session', 'E-mail', 'Envoyé'])
  })

  it('e-mail d’annulation en échec : « En échec » ; non envoyé (case non cochée) : absent', async () => {
    const mail = envoi(9, '2026-12-15', [], { statut: 'NON_ENVOYE', nom_plan: 'Annulation de la session', annulation_session: true })
    await ouvrirOnglet({ fiche: { ...FICHE, statut: 'ANNULEE', date_annulation: '2026-12-15' }, envois: [ENVOIS[0], mail] })
    expect(resume(lignes(/Avant la formation/)[1])).toEqual(['Annulation de la session', 'E-mail', 'En échec'])
    expect(iconeEnvoi(mail)).toBe('enveloppe')
  })

  it('session sans envoi : message', async () => {
    await ouvrirOnglet({ envois: [] })
    expect(await screen.findByText('Aucun envoi pour cette session.')).toBeTruthy()
  })

  it('envois illisibles : message d’erreur', async () => {
    await ouvrirOnglet({ envois: null })
    expect(await screen.findByRole('alert')).toBeTruthy()
  })
})

describe('règles du suivi (SCRUM-285)', () => {
  it('types, icône, noms, état et envois suivis', () => {
    expect(typesEnvoi(ENVOIS[5]).map((t) => t.libelle)).toEqual(['Document', 'Questionnaire'])
    expect(typesEnvoi({ elements: [], attente: 'QUESTIONNAIRE', code_plan: 'POSITIONNEMENT' }).map((t) => t.libelle)).toEqual(['Quiz'])
    expect(typesEnvoi({ elements: [{ type: 'FICHIER', nom: 'Livret.pdf' }] }).map((t) => t.libelle)).toEqual(['Document'])
    // SCRUM-290 : facture envoyée par e-mail
    expect(typesEnvoi({ elements: [{ type: 'FACTURE', nom: 'Facture FAC-2026-0001' }] }).map((t) => [t.libelle, t.icone])).toEqual([['Facture', 'tarif']])
    expect([iconeEnvoi(ENVOIS[1]), iconeEnvoi(ENVOIS[3]), iconeEnvoi(ENVOIS[0]), iconeEnvoi({ elements: [], attente: '' })])
      .toEqual(['quiz', 'questionnaire', 'doc', 'doc'])
    expect([nomsEnvoi(ENVOIS[7]), nomsEnvoi({ elements: [], nom_plan: '' })]).toEqual([['Satisfaction à froid'], ['Envoi']])
    expect(etatSuivi({ ...ENVOIS[0], echecs: 1 }).texte).toBe('En échec')
    expect(envoisSuivis([{ id: 1 }, { id: 2, annulation_session: true, statut: 'PROGRAMME' }, { id: 3, annulation_session: true, statut: 'ENVOYE' }])
      .map((e) => e.id)).toEqual([1, 3])
    expect(envoisSuivis(null)).toEqual([])
  })
})
