// Someone's profile, opened by clicking them on the leaderboard: their banner,
// picture, name style, level and pet, then the stats summary their app shares
// (counts, the last 12 weeks, achievements, pets found). Time studied and
// coins aren't shared.

import { useEffect, useState } from 'react'
import { RARITIES, shownAchievements, RARITY_INFO, SPECIES, rarityRank, speciesOf, type PlayerProfile } from '@shared/profile'
import { api, errorText } from '../lib/api'
import { Modal, Spinner, cx } from './ui'
import { Avatar, Banner, RarityPill, StyledName } from './ProfileBits'
import { PetArt } from './PetArt'
import { Tile, WeeklyChart } from './ProfileStats'

const n = (x: number) => x.toLocaleString()

export function PlayerProfileModal({ name, onClose }: { name: string | null; onClose: () => void }) {
  const [p, setP] = useState<PlayerProfile | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!name) return
    setP(null)
    setError(null)
    let live = true
    api.profile
      .player({ name })
      .then((r) => live && setP(r))
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [name])
  return (
    <Modal open={!!name} onClose={onClose} wide title={name ?? ''}>
      {error ? (
        <p className="py-10 text-center text-muted">{error}</p>
      ) : !p ? (
        <div className="grid place-items-center py-16">
          <Spinner className="size-6 text-muted" />
        </div>
      ) : (
        <Player p={p} />
      )}
    </Modal>
  )
}

function Player({ p }: { p: PlayerProfile }) {
  const s = p.stats
  const pet = p.pet ? speciesOf(p.pet.species) : undefined
  const earned = new Set(s?.achievements ?? [])
  const found = new Map((s?.pets ?? []).map((x) => [x.species, x]))
  const listed = RARITIES.reduce((a, r) => a + SPECIES[r].length, 0)
  const listedFound = (s?.pets ?? []).filter((x) => x.rarity !== 'mythical').length
  return (
    <div className="flex flex-col gap-5">
      <div className="overflow-hidden rounded-xl border border-line">
        <Banner id={p.banner} className="h-24" />
        <div className="relative flex flex-wrap items-end justify-between gap-3 px-5 pb-4">
          <div className="flex items-end gap-4">
            <Avatar value={p.picture ?? p.avatar} size={76} className="-mt-9 ring-4 ring-surface" />
            <div className="min-w-0 pb-1">
              <div className="truncate text-[1.4rem] leading-tight font-bold tracking-tight">
                <StyledName name={p.name} style={p.nameStyle} />
              </div>
              <div className="text-[0.84rem] text-muted">
                Level {p.level} · {n(p.xp)} XP{p.joined ? ` · joined ${new Date(p.joined).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` : ''}
              </div>
            </div>
          </div>
          {p.pet && pet && (
            <div className="flex items-center gap-2 pb-1 text-[0.84rem] text-muted">
              <PetArt species={p.pet.species} size={40} rarity={p.pet.rarity} className={`pet-${p.pet.rarity}`} />
              <span>
                {pet.name} is out
                <br />
                <RarityPill rarity={p.pet.rarity} />
              </span>
            </div>
          )}
        </div>
      </div>

      {!s ? (
        <p className="rounded-lg bg-surface-2 px-4 py-3 text-[0.9rem] text-muted">{p.name} hasn’t shared their stats yet. They show up once they open Studywise on the latest version.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="This week" value={`${n(p.weekXp)} XP`} />
            <Tile label="Topics finished" value={n(s.topics)} />
            <Tile label="Weeks completed" value={n(s.weeks)} />
            <Tile label="Cards reviewed" value={n(s.reviews)} sub={`${n(s.decks)} flashcard review${s.decks === 1 ? '' : 's'}`} />
            <Tile label="Best streak" value={`${s.bestStreak} day${s.bestStreak === 1 ? '' : 's'}`} />
            <Tile label="Weekly wins" value={`${n(s.weeklyWins)} 👑`} />
            <Tile label="Weeks shared" value={n(s.shares)} sub={`added ${n(s.downloads)} time${s.downloads === 1 ? '' : 's'}`} />
            <Tile label="Achievements" value={`${earned.size} / ${shownAchievements(earned).length}`} />
          </div>

          {s.history.length > 0 && <WeeklyChart weeks={s.history.map((h) => ({ ...h, start: h.start ?? new Date().toISOString() }))} metrics={['xp', 'reviews']} />}

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-xl border border-line bg-surface p-5">
              <h3 className="mb-3 font-semibold">Achievements</h3>
              {earned.size ? (
                <div className="flex flex-wrap gap-2">
                  {shownAchievements(earned).filter((a) => earned.has(a.id)).map((a) => (
                    <span key={a.id} title={a.description} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[0.8rem] font-medium">
                      <span>{a.emoji}</span>
                      {a.name}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[0.9rem] text-muted">None yet.</p>
              )}
            </div>
            <div className="rounded-xl border border-line bg-surface p-5">
              <div className="mb-3 flex items-baseline justify-between">
                <h3 className="font-semibold">Pets</h3>
                <span className="text-[0.82rem] text-muted">
                  {listedFound} of {listed} found
                </span>
              </div>
              {found.size ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(70px,1fr))] gap-2">
                  {[...found.values()]
                    .sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity))
                    .map((x) => (
                      <div key={x.species} className="flex flex-col items-center gap-1 rounded-lg bg-surface-2 p-2 text-center" title={`${RARITY_INFO[x.rarity].name} ${speciesOf(x.species)?.name ?? ''}`}>
                        <PetArt species={x.species} size={40} rarity={x.rarity} className={cx(x.rarity === 'mythical' && 'pet-mythical')} />
                        <span className="text-[0.72rem] font-medium">
                          {speciesOf(x.species)?.name}
                          {x.count > 1 ? ` ×${x.count}` : ''}
                        </span>
                      </div>
                    ))}
                </div>
              ) : (
                <p className="text-[0.9rem] text-muted">No pets yet.</p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
