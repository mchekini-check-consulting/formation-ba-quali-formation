import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { idLigneEnvoi, libelleModeTableau, pastilleEnvoi } from './regleEnvoi'
import { reperesPresents } from './regleFiche'
import { bandeauDocuments } from './reglePlanType'
import { OngletDocuments } from './OngletDocuments'

// Maquettes XE6 et XE7 : onglet Documents en tableau épuré (pastilles grises, point orange pour les états à traiter,
// date réelle de départ dans l'infobulle du ⓘ, « Me le rappeler » affiché « Manuellement », bandeaux discrets)
const ENVOI = { id: 4, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE', statut: 'PROGRAMME', elements: [], destinataires: [] }

describe('Règles du tableau des envois (XE6)', () => {
  it('pastille de chaque état, point orange seulement pour ceux qui demandent une action', () => {
    expect(pastilleEnvoi(ENVOI)).toEqual({ texte: 'Prévu', action: false })
    expect(pastilleEnvoi(ENVOI, { aEnvoyerMaintenant: true })).toEqual({ texte: 'À envoyer', action: true })
    expect(pastilleEnvoi({ ...ENVOI, statut: 'ENVOYE', depart: { date: '2026-11-07', heure: '09:05' } }))
      .toEqual({ texte: 'Envoyé', action: false, info: 'Envoyé le 07/11/2026 à 09 h 05' })
    expect(pastilleEnvoi({ ...ENVOI, statut: 'ENVOYE', depart: { date: '2026-11-07', heure: '09:05' }, echecs: 1 }))
      .toEqual({ texte: 'Envoyé · 1 échec', action: true, echecs: 1 })
    expect(pastilleEnvoi({ ...ENVOI, attente: 'DOCUMENT' }, { incomplet: true })).toEqual({ texte: 'Document à ajouter', action: true })
    expect(pastilleEnvoi({ ...ENVOI, attente: 'QUESTIONNAIRE' }, { incomplet: true })).toEqual({ texte: 'Questionnaire à choisir', action: true })
    expect(pastilleEnvoi(ENVOI, { bloque: true })).toEqual({ texte: 'Bloqué', action: true })
    expect(pastilleEnvoi({ ...ENVOI, statut: 'NON_ENVOYE' })).toEqual({ texte: 'Non envoyé', action: true })
    expect(pastilleEnvoi({ ...ENVOI, statut: 'ANNULE' })).toEqual({ texte: 'Annulé', action: false })
  })

  it('mode « Me le rappeler » affiché « Manuellement » ; identifiant de ligne', () => {
    expect(libelleModeTableau('RAPPEL')).toBe('Manuellement')
    expect(libelleModeTableau('AUTOMATIQUE')).toBe('Automatique')
    expect(idLigneEnvoi(ENVOI)).toBe('envoi-4')
  })

  it('bandeau « N envois attendent leur document » : seulement les envois sans fichier pas encore partis', () => {
    const attente = { ...ENVOI, attente: 'DOCUMENT' }
    expect(bandeauDocuments([ENVOI])).toBeNull()
    expect(bandeauDocuments([attente, { ...attente, id: 5, statut: 'ENVOYE' }])).toEqual({
      titre: '1 envoi attend son document', texte: '· il ne partira pas tant que le document n’est pas ajouté', premier: attente,
    })
    expect(bandeauDocuments([attente, { ...attente, id: 5 }]).titre).toBe('2 envois attendent leur document')
  })

  it('onglet Questionnaires : « N envois attendent leur questionnaire », seulement les envois qui attendent un questionnaire', () => {
    const attente = { ...ENVOI, attente: 'QUESTIONNAIRE' }
    expect(bandeauDocuments([attente])).toBeNull()
    expect(bandeauDocuments([attente, { ...attente, id: 5 }], 'QUESTIONNAIRE')).toEqual({
      titre: '2 envois attendent leur questionnaire', texte: '· ils ne partiront pas tant que le questionnaire n’est pas choisi', premier: attente,
    })
  })
})

describe('Repères Qualiopi cochés (demande de la BA)', () => {
  it('repère coché par le code du plan type, la référence d’un élément ou le nom ; envoi annulé ignoré', () => {
    const presents = reperesPresents([
      { ...ENVOI, code_plan: 'DEVIS', nom_plan: 'Devis' },
      { ...ENVOI, elements: [{ type: 'QUESTIONNAIRE', reference: 'origine-SATISFACTION_CHAUD', nom: 'Mon avis' }] },
      { ...ENVOI, elements: [{ type: 'FICHIER', reference: '41', nom: 'Règlement Intérieur 2026.pdf' },
        { type: 'DOCUMENT', reference: 'CONTRAT', nom: 'Contrat' }] },
      { ...ENVOI, statut: 'ANNULE', elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }] },
    ])
    expect([...presents]).toEqual(['Devis', 'Convention ou contrat', 'Règlement intérieur', 'Satisfaction à chaud'])
  })

  it('colonne des repères : repères présents dans les envois cochés', async () => {
    const session = { id: 5, date_debut: '2026-12-03', date_fin: '2026-12-05', statut: 'PLANIFIEE' }
    const envois = [{ ...ENVOI, elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }] }]
    vi.stubGlobal('fetch', vi.fn(async (url) => ({ ok: true, status: 200, json: async () => (url.endsWith('/envois/') ? { envois } : {}) })))
    render(<OngletDocuments session={session} onChoisirPlan={() => {}} />)
    await screen.findByText('Convocation')
    fireEvent.click(screen.getByRole('button', { name: 'Voir les repères Qualiopi' }))
    const fiche = screen.getByRole('complementary', { name: 'Repères Qualiopi' })
    expect(fiche.querySelectorAll('.od-present')).toHaveLength(1)
    expect(fiche.querySelector('.od-present').textContent).toBe('Convocation indicateur 9 (présent dans les envois)')
  })
})

describe('Onglet Documents en tableau (XE6)', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it('« Voir l’envoi » fait défiler jusqu’à la ligne ; envoi bloqué : « Bloqué », son motif, ni « Envoyer »', async () => {
    const session = { id: 5, date_debut: '2026-12-03', date_fin: '2026-12-05', statut: 'PLANIFIEE' }
    const envois = [
      { ...ENVOI, id: 1, attente: 'DOCUMENT', nom_plan: 'Certificat de réalisation', date: '2026-12-08' },
      { ...ENVOI, id: 2, nom_plan: 'Contrat de formation', motif_blocage: 'Aucun particulier dans la session', categories_plan: 'PARTICULIER',
        elements: [{ type: 'DOCUMENT', reference: 'CONTRAT', nom: 'Contrat de formation' }], mode: 'RAPPEL' },
    ]
    vi.stubGlobal('fetch', vi.fn(async (url) => ({
      ok: true, status: 200, json: async () => (url.endsWith('/envois/') ? { envois } : { adresse_renseignee: true }),
    })))
    render(<OngletDocuments session={session} onChoisirPlan={() => {}} />)
    expect(await screen.findByRole('heading', { name: 'Envois programmés · 2 envois' })).toBeTruthy()
    const ligne = document.getElementById('envoi-1')
    ligne.scrollIntoView = vi.fn()
    fireEvent.click(screen.getByRole('button', { name: 'Voir l’envoi' }))
    expect(ligne.scrollIntoView).toHaveBeenCalled()
    const bloque = document.getElementById('envoi-2')
    expect(bloque.querySelector('.te-etat').textContent).toBe('Bloqué')
    expect(within(bloque).getByText('Aucun particulier dans la session')).toBeTruthy()
    expect(within(bloque).getByText('Manuellement')).toBeTruthy()
    expect(within(bloque).queryByRole('button', { name: /^Envoyer/ })).toBeNull()
    expect(within(bloque).getByRole('button', { name: /^Modifier l’envoi/ })).toBeTruthy()
  })
})
