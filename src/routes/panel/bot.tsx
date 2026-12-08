import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { api, streamSse } from "@/panel/api";
import {
  ActionResult,
  ConfirmButton,
  buttonClass,
  inputClass,
  primaryButtonClass,
  usePanelAction,
} from "@/panel/actions";
import { BotProfile } from "@/panel/BotProfile";
import { BOTS, type BotKey } from "@/panel/bots";
import { Drawer } from "@/panel/Drawer";
import { BlocksEditor } from "@/panel/embed/BlocksEditor";
import { ClassicEditor } from "@/panel/embed/ClassicEditor";
import { emptyDoc, newEmbed, normalize, type Doc } from "@/panel/embed/doc";
import { MessagePreview } from "@/panel/embed/Preview";
import { ago, dateTime, roleHex } from "@/panel/format";
import { useMeta } from "@/panel/hooks";
import { RolePicker } from "@/panel/RolePicker";
import { useSession } from "@/panel/session";
import type { RoleMeta } from "@/panel/types";
import { Avatar, Badge, Card, Notice, Segmented, Toggle, selectClass } from "@/panel/ui";

export const Route = createFileRoute("/panel/bot")({
  component: BotPage,
});

interface BotStatus {
  bot: BotKey;
  title: string;
  user_id: string | null;
  name: string;
  avatar: string;
  ready: boolean;
  online: boolean;
  configured: boolean;
  run_id: number;
  version: string;
  started_at: number;
  seen_at: number;
}

interface CommandRow {
  name: string;
  description: string;
  bot: BotKey;
  enabled: boolean;
  /** null: genel komut rolleri geçerli */
  roles: string[] | null;
}

interface GuildTag {
  role_id: string | null;
  enabled: boolean;
  auto_add: boolean;
  auto_remove: boolean;
}

interface TempVoice {
  enabled: boolean;
  hub_id: string | null;
  category_id: string | null;
  name: string;
  limit: number;
  interface_channel_id: string | null;
  interface_message_id: string | null;
  member_role_id: string | null;
}

interface Verify {
  enabled: boolean;
  role_id: string | null;
  remove_role_id: string | null;
  captcha: boolean;
  min_age_days: number;
}

interface BotVoice {
  channel: { channel_id: string; name: string | null } | null;
  stay: string | null;
}

interface BotInfo {
  user: { id: string; name: string; avatar: string };
  ready: boolean;
  bots: BotStatus[];
  /** Her botun bulunduğu ses kanalı ve "hep seste kal" kanalı (null: kapalı) */
  voices: Record<BotKey, BotVoice>;
  default_roles: string[];
  commands: CommandRow[];
  guild_tag: GuildTag;
  temp_voice: TempVoice;
  verify: Verify;
  /** /sesolustur'un kalıcı ses kanalı açtığı kategori (null: seçilmemiş) */
  voice_category: string | null;
  /** Bu rollerdekiler /ban ile banlanamaz; sadece panelden admin/owner. */
  ban_protected_roles: string[];
  locked: { id: string; name: string; reason: string; at: number }[];
}

interface PanelButton {
  role_id: string;
  label: string;
  emoji: string | null;
  style: string;
}

interface RolePanel {
  id: number;
  channel_id: string;
  message_id: string | null;
  title: string;
  description: string;
  color: number;
  buttons: PanelButton[];
  /** Embed sekmesinin tam tasarımı; yoksa title/description/color'dan basit embed gider. */
  design: Doc | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

interface ReactionRow {
  message_id: string;
  channel_id: string;
  emoji_key: string;
  emoji: string;
  role_id: string;
  created_by: string;
  created_at: number;
}

interface LogLine {
  seq: number;
  at: number;
  level: string;
  target: string;
  text: string;
}

type Tab = "genel" | "profil" | "komutlar" | "paneller" | "log";

const TABS: { value: Tab; label: string }[] = [
  { value: "genel", label: "Genel" },
  { value: "profil", label: "Durum ve profil" },
  { value: "komutlar", label: "Komutlar" },
  { value: "paneller", label: "Rol panelleri" },
  { value: "log", label: "Terminal logu" },
];

/** Panelden/komuttan verilebilen roller: @everyone ve entegrasyon rolleri hariç. */
const assignable = (roles: RoleMeta[] | undefined) =>
  (roles ?? []).filter((r) => !r.managed && r.name !== "@everyone");

const smallButton =
  "rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-background/60 hover:text-foreground";

function BotPage() {
  const session = useSession();
  const isOwner = session.level === "owner";
  const [tab, setTab] = useState<Tab>("genel");
  const q = useQuery({
    queryKey: ["panel", "bot"],
    queryFn: () => api<BotInfo>("GET", "/bot"),
    enabled: session.level !== "mod",
  });

  if (session.level === "mod") return <Notice empty="Bot sayfası admin ve owner içindir." />;

  let body;
  if (tab === "paneller") body = <RolePanels />;
  else if (tab === "profil") body = <BotProfile isOwner={isOwner} />;
  else if (tab === "log") body = <TerminalTab />;
  else if (q.error) body = <Notice error={q.error} />;
  else if (!q.data)
    body = <p className="py-8 text-center text-sm text-muted-foreground">Yükleniyor…</p>;
  else if (tab === "genel") body = <General info={q.data} isOwner={isOwner} />;
  else
    body = (
      <Commands
        key={JSON.stringify([q.data.default_roles, q.data.commands, q.data.ban_protected_roles])}
        info={q.data}
        isOwner={isOwner}
      />
    );

  return (
    <div className="space-y-4">
      <Segmented value={tab} options={TABS} onChange={setTab} label="Bot bölümleri" />
      {body}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Genel

function VoiceCard({ voices }: { voices: Record<BotKey, BotVoice> }) {
  const [bot, setBot] = useState<BotKey>("voice");
  return (
    <Card title="Ses">
      <div className="space-y-3">
        <Segmented value={bot} options={BOTS} onChange={setBot} label="Hangi bot" />
        <VoiceOf key={`${bot}${JSON.stringify(voices[bot])}`} bot={bot} voice={voices[bot]} />
      </div>
    </Card>
  );
}

function VoiceOf({ bot, voice }: { bot: BotKey; voice: BotVoice }) {
  const meta = useMeta();
  const voiceChannels = (meta.data?.channels ?? []).filter(
    (c) => c.kind === "voice" || c.kind === "stage",
  );
  const label = BOTS.find((b) => b.value === bot)?.label ?? bot;
  const [channel, setChannel] = useState(voice.channel?.channel_id ?? "");
  const join = usePanelAction(() => api("POST", `/bot/voice?bot=${bot}`, { channel_id: channel }), {
    success: `${label} botu sese girdi`,
  });
  const leave = usePanelAction(() => api("DELETE", `/bot/voice?bot=${bot}`), {
    success: `${label} botu sesten çıktı`,
  });
  const stay = usePanelAction(
    (channelId: string | null) =>
      api("PUT", `/bot/voice/stay?bot=${bot}`, { channel_id: channelId }),
    { success: "Kaydedildi" },
  );
  // Açarken seçili kanal, seçim yoksa botun şu an bulunduğu kanal tutulur.
  const stayTarget = channel || voice.channel?.channel_id || "";
  const stayName = voice.stay
    ? (voiceChannels.find((c) => c.id === voice.stay)?.name ?? voice.stay)
    : null;

  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        {label} botu:{" "}
        {voice.channel ? (
          <span className="text-foreground">#{voice.channel.name ?? voice.channel.channel_id}</span>
        ) : (
          "seste değil"
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Ses kanalı"
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          className={selectClass}
        >
          <option value="">Ses kanalı seç…</option>
          {voiceChannels.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!channel || join.busy}
          onClick={() => join.run(undefined)}
          className={primaryButtonClass}
        >
          Sese sok
        </button>
        {voice.channel && (
          <button
            type="button"
            disabled={leave.busy}
            onClick={() => leave.run(undefined)}
            className={buttonClass}
          >
            Sesten çıkar
          </button>
        )}
      </div>
      <Toggle
        checked={voice.stay !== null}
        disabled={stay.busy || (voice.stay === null && !stayTarget)}
        onChange={(on) => stay.run(on ? stayTarget : null)}
        label="Bot açıkken hep seste kalsın"
      />
      {stayName ? (
        <p className="text-xs text-muted-foreground">
          {label} botu <span className="text-foreground">#{stayName}</span> kanalında tutuluyor:
          açılışta girer; atılır, taşınır ya da bağlantısı düşerse birkaç saniye içinde geri döner.
          Sese sokmak kanalı değiştirir, sesten çıkarmak bunu kapatır.
        </p>
      ) : (
        !stayTarget && (
          <p className="text-xs text-muted-foreground">Açmak için önce bir ses kanalı seç.</p>
        )
      )}
      <ActionResult msg={join.msg ?? leave.msg ?? stay.msg} />
      <p className="text-xs text-muted-foreground">
        Dört botun her biri ayrı ayrı sese sokulabilir. Botlar seste sadece durur, ses çalmaz.
        Discord'da /join ve /leave Voice botunu yönetir.
      </p>
    </div>
  );
}

function General({ info, isOwner }: { info: BotInfo; isOwner: boolean }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <BotsCard bots={info.bots} />
      <VoiceCard voices={info.voices} />
      <TempVoiceCard key={`tv${JSON.stringify(info.temp_voice)}`} value={info.temp_voice} />
      <VoiceCategoryCard key={`vc${info.voice_category}`} value={info.voice_category} />
      <VerifyCard key={`v${JSON.stringify(info.verify)}`} value={info.verify} />
      <GuildTagCard key={JSON.stringify(info.guild_tag)} tag={info.guild_tag} />
      {info.locked.length > 0 && (
        <Card title="Komutları kilitlenenler" className="lg:col-span-2">
          <p className="mb-3 text-xs text-muted-foreground">
            /ban, /kick, /timeout, /purge, /nuke ya da /toplurol sınırını aşanların Discord
            komutları kilitlenir.
          </p>
          <ul className="space-y-2">
            {info.locked.map((l) => (
              <LockedRow key={l.id} item={l} isOwner={isOwner} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function GuildTagCard({ tag }: { tag: GuildTag }) {
  const meta = useMeta();
  const roles = assignable(meta.data?.roles);
  const [form, setForm] = useState<GuildTag>(tag);
  const [given, setGiven] = useState<number | null>(null);
  const save = usePanelAction(() => api("PUT", "/bot/guild-tag", form), { success: "Kaydedildi" });
  const give = usePanelAction(
    async () => {
      const r = await api<{ count: number }>("POST", "/bot/guild-tag/give");
      setGiven(r.count);
    },
    { success: "Dağıtım başladı" },
  );

  return (
    <Card title="Sunucu etiketi rolü">
      <p className="mb-3 text-xs text-muted-foreground">
        Sunucunun etiketini profilinde taşıyana rol verilir, etiketi kaldırandan alınır. Discord'dan
        /guildrolesetup ile de ayarlanır.
      </p>
      <div className="space-y-3">
        <select
          aria-label="Etiket rolü"
          value={form.role_id ?? ""}
          onChange={(e) => setForm({ ...form, role_id: e.target.value || null })}
          className={`${selectClass} w-full`}
        >
          <option value="">Rol seç…</option>
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-4">
          <Toggle
            checked={form.enabled}
            onChange={(v) => setForm({ ...form, enabled: v })}
            label="açık"
          />
          <Toggle
            checked={form.auto_add}
            onChange={(v) => setForm({ ...form, auto_add: v })}
            label="etiketi takana ver"
          />
          <Toggle
            checked={form.auto_remove}
            onChange={(v) => setForm({ ...form, auto_remove: v })}
            label="kaldırandan al"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={save.busy}
            onClick={() => save.run(undefined)}
            className={primaryButtonClass}
          >
            Kaydet
          </button>
          {tag.role_id && (
            <ConfirmButton
              label="Etiketi takanlara şimdi ver"
              danger={false}
              confirmText="Etiketi takıp rolü olmayan herkese verilsin mi?"
              busy={give.busy}
              onConfirm={() => give.run(undefined)}
            />
          )}
          <ActionResult msg={save.msg ?? give.msg} />
        </div>
        {given !== null && (
          <p className="text-xs text-muted-foreground">
            {given === 0
              ? "Etiketi takıp da rolü olmayan kimse yok."
              : `${given} kişiye arka planda veriliyor.`}
          </p>
        )}
      </div>
    </Card>
  );
}

function VoiceCategoryCard({ value }: { value: string | null }) {
  const meta = useMeta();
  const categories = (meta.data?.channels ?? []).filter((c) => c.kind === "category");
  const [category, setCategory] = useState(value ?? "");
  const save = usePanelAction(
    () => api("PUT", "/bot/voice-category", { category_id: category || null }),
    { success: "Kaydedildi" },
  );
  const missing = value !== null && meta.data && !categories.some((c) => c.id === value);
  return (
    <Card title="Ses kanalı oluşturma · 667 Voice">
      <p className="mb-3 text-xs text-muted-foreground">
        Discord'da /sesolustur kalıcı ses kanalını bu kategoride, kategorinin izinleriyle (senkron)
        açar; erişim rolü seçilirse o role de açılır. Kanal boşalınca silinmez. Komutu sadece owner
        ve admin kullanabilir.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className={`${selectClass} min-w-0 flex-1`}
        >
          <option value="">Seçilmedi: komut kanal açmaz</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={save.busy || category === (value ?? "")}
          onClick={() => save.run(undefined)}
          className={primaryButtonClass}
        >
          Kaydet
        </button>
      </div>
      {missing && (
        <p className="mt-2 text-xs text-destructive">Seçili kategori sunucuda bulunamadı.</p>
      )}
      <ActionResult msg={save.msg} />
    </Card>
  );
}

function TempVoiceCard({ value }: { value: TempVoice }) {
  const meta = useMeta();
  const channels = meta.data?.channels ?? [];
  const voices = channels.filter((c) => c.kind === "voice");
  const categories = channels.filter((c) => c.kind === "category");
  const roles = (meta.data?.roles ?? []).filter((r) => !r.managed && r.name !== "@everyone");
  const [form, setForm] = useState<TempVoice>(value);
  const save = usePanelAction(() => api("PUT", "/bot/temp-voice", form), {
    success: "Kaydedildi",
  });
  const setup = usePanelAction(() => api("POST", "/bot/temp-voice/setup"), {
    success: "Kuruldu: kategori, oda oluşturma kanalı ve buton paneli hazır",
  });
  const iface = channels.find((c) => c.id === value.interface_channel_id);

  return (
    <Card title="Özel odalar · 667 Voice">
      <p className="mb-3 text-xs text-muted-foreground">
        Oda oluşturma kanalına giren üyeye kendi ses odası açılır, oda boşalınca silinir. Sahibi
        odasını paneldeki butonlarla yönetir: isim, limit, gizlilik, bekleme odası, sohbet, güven,
        davet, at, bölge, engel, sahiplenme, devir ve silme. Discord'da /tempvoice ile de kurulur.
      </p>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background/40 p-3">
          <ConfirmButton
            label={value.interface_channel_id ? "Yeniden kur" : "Discord'da kur"}
            danger={false}
            confirmText="Eksik kanallar oluşturulsun ve buton paneli (yeniden) gönderilsin mi?"
            busy={setup.busy}
            onConfirm={() => setup.run(undefined)}
          />
          <span className="text-xs text-muted-foreground">
            {iface ? `Buton paneli: #${iface.name}` : "Henüz kurulmadı"}
          </span>
        </div>
        <label className="block space-y-1 text-xs text-muted-foreground">
          <span>Oda oluşturma kanalı</span>
          <select
            value={form.hub_id ?? ""}
            onChange={(e) => setForm({ ...form, hub_id: e.target.value || null })}
            className={`${selectClass} w-full`}
          >
            <option value="">Ses kanalı seç…</option>
            {voices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-xs text-muted-foreground">
          <span>Odaların açılacağı kategori</span>
          <select
            value={form.category_id ?? ""}
            onChange={(e) => setForm({ ...form, category_id: e.target.value || null })}
            className={`${selectClass} w-full`}
          >
            <option value="">Oda açma kanalının kategorisi</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-xs text-muted-foreground">
          <span>Temel rol (kilit ve gizlilik bu role uygulanır)</span>
          <select
            value={form.member_role_id ?? ""}
            onChange={(e) => setForm({ ...form, member_role_id: e.target.value || null })}
            className={`${selectClass} w-full`}
          >
            <option value="">@everyone</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <span className="block text-[11px] leading-relaxed">
            Odalar kategorinin izinleriyle açılır. Temel rol seçiliyse oda sahibi kilitleyip
            gizlediğinde sadece bu rolün izni değişir, @everyone izni kategoriden geldiği gibi
            kalır.
          </span>
        </label>
        <div className="flex flex-wrap gap-3">
          <label className="min-w-0 flex-1 space-y-1 text-xs text-muted-foreground">
            <span>Oda adı ({"{name}"} = üyenin adı)</span>
            <input
              value={form.name}
              maxLength={90}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className={`${inputClass} w-full`}
            />
          </label>
          <label className="w-28 space-y-1 text-xs text-muted-foreground">
            <span>Kişi sınırı</span>
            <input
              type="number"
              min={0}
              max={99}
              value={form.limit}
              onChange={(e) =>
                setForm({ ...form, limit: Math.max(0, Math.min(99, Number(e.target.value) || 0)) })
              }
              className={`${inputClass} w-full`}
            />
          </label>
        </div>
        <Toggle
          checked={form.enabled}
          onChange={(v) => setForm({ ...form, enabled: v })}
          label="açık"
        />
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={save.busy}
            onClick={() => save.run(undefined)}
            className={primaryButtonClass}
          >
            Kaydet
          </button>
          <ActionResult msg={setup.msg ?? save.msg} />
        </div>
      </div>
    </Card>
  );
}

function VerifyCard({ value }: { value: Verify }) {
  const meta = useMeta();
  const roles = assignable(meta.data?.roles);
  const texts = (meta.data?.channels ?? []).filter(
    (c) => c.kind === "text" || c.kind === "announcement",
  );
  const [form, setForm] = useState<Verify>(value);
  const [channel, setChannel] = useState("");
  const save = usePanelAction(() => api("PUT", "/bot/verify", form), { success: "Kaydedildi" });
  const post = usePanelAction(() => api("POST", "/bot/verify/panel", { channel_id: channel }), {
    success: "Panel gönderildi",
  });
  const roleSelect = (label: string, key: "role_id" | "remove_role_id", empty: string) => (
    <label className="block space-y-1 text-xs text-muted-foreground">
      <span>{label}</span>
      <select
        value={form[key] ?? ""}
        onChange={(e) => setForm({ ...form, [key]: e.target.value || null })}
        className={`${selectClass} w-full`}
      >
        <option value="">{empty}</option>
        {roles.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <Card title="Doğrulama · 667 User">
      <p className="mb-3 text-xs text-muted-foreground">
        Üye paneldeki butona basar, açıksa basit bir toplama sorusunu cevaplar ve doğrulama rolünü
        alır. Kanalları sadece bu role açarsan sunucu doğrulanmamışlara kapalı olur. Yeni gelenlere
        doğrulanmamış rolünü Otomasyon › Otomatik rol ile verebilirsin.
      </p>
      <div className="space-y-3">
        {roleSelect("Verilecek rol", "role_id", "Rol seç…")}
        {roleSelect("Doğrulanınca alınacak rol (opsiyonel)", "remove_role_id", "yok")}
        <label className="block w-40 space-y-1 text-xs text-muted-foreground">
          <span>En az hesap yaşı (gün)</span>
          <input
            type="number"
            min={0}
            max={365}
            value={form.min_age_days}
            onChange={(e) =>
              setForm({
                ...form,
                min_age_days: Math.max(0, Math.min(365, Number(e.target.value) || 0)),
              })
            }
            className={`${inputClass} w-full`}
          />
        </label>
        <div className="flex flex-wrap gap-4">
          <Toggle
            checked={form.enabled}
            onChange={(v) => setForm({ ...form, enabled: v })}
            label="açık"
          />
          <Toggle
            checked={form.captcha}
            onChange={(v) => setForm({ ...form, captcha: v })}
            label="toplama sorusu sor"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={save.busy}
            onClick={() => save.run(undefined)}
            className={primaryButtonClass}
          >
            Kaydet
          </button>
        </div>
        {value.enabled && value.role_id && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <select
              aria-label="Panel kanalı"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              className={selectClass}
            >
              <option value="">Panel kanalı seç…</option>
              {texts.map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!channel || post.busy}
              onClick={() => post.run(undefined)}
              className={buttonClass}
            >
              Doğrulama panelini gönder
            </button>
          </div>
        )}
        <ActionResult msg={save.msg ?? post.msg} />
      </div>
    </Card>
  );
}

function BotsCard({ bots }: { bots: BotStatus[] }) {
  return (
    <Card title="Botlar" className="lg:col-span-2">
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {bots.map((b) => (
          <li
            key={b.bot}
            className="flex items-center gap-3 rounded-lg border border-border bg-background/40 p-3"
          >
            <Avatar src={b.avatar || null} size={36} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{b.name || b.title}</p>
              <p className="truncate text-xs text-muted-foreground">
                {!b.configured
                  ? "token ayarlı değil"
                  : b.online
                    ? `çalışıyor · ${ago(b.started_at)} başladı`
                    : b.seen_at
                      ? `kapalı · son görülme ${ago(b.seen_at)}`
                      : "hiç başlamadı"}
              </p>
            </div>
            <Badge tone={b.online ? "accent" : b.configured ? "danger" : "muted"}>
              {b.online ? "açık" : "kapalı"}
            </Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function LockedRow({ item, isOwner }: { item: BotInfo["locked"][number]; isOwner: boolean }) {
  const unlock = usePanelAction(() => api("POST", `/bot/locks/${item.id}/release`), {
    success: "Kilit açıldı",
  });
  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <span className="min-w-0 flex-1">
        {item.name}{" "}
        <span className="text-xs text-muted-foreground">
          ({item.id}) · {item.reason} · {dateTime(item.at)}
        </span>
      </span>
      {isOwner && (
        <button
          type="button"
          disabled={unlock.busy}
          onClick={() => unlock.run(undefined)}
          className={buttonClass}
        >
          kilidi aç
        </button>
      )}
      <ActionResult msg={unlock.msg} />
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// Komutlar

function Commands({ info, isOwner }: { info: BotInfo; isOwner: boolean }) {
  const meta = useMeta();
  const roles = assignable(meta.data?.roles);
  const [defaults, setDefaults] = useState(info.default_roles);
  const [rows, setRows] = useState(info.commands);
  const [protectedRoles, setProtectedRoles] = useState(info.ban_protected_roles);
  const set = (name: string, patch: Partial<CommandRow>) =>
    setRows((rs) => rs.map((r) => (r.name === name ? { ...r, ...patch } : r)));
  const save = usePanelAction(
    () =>
      api("PUT", "/bot/commands", {
        default_roles: defaults,
        commands: Object.fromEntries(
          rows.map((r) => [r.name, { enabled: r.enabled, roles: r.roles }]),
        ),
        ban_protected_roles: protectedRoles,
      }),
    { success: "Komut yetkileri kaydedildi" },
  );

  return (
    <div className="space-y-4">
      <Card title="Genel komut rolleri">
        <p className="mb-3 text-xs text-muted-foreground">
          Aşağıda ayrı rol seçilmeyen komutları bu rollerdeki üyeler kullanabilir. Sunucu
          yöneticiliği muafiyet sağlamaz: rol yoksa kimse kullanamaz.
        </p>
        <RolePicker value={defaults} onChange={setDefaults} roles={roles} disabled={!isOwner} />
      </Card>
      <Card title="Sadece panelden banlanabilen roller">
        <p className="mb-3 text-xs text-muted-foreground">
          Bu rollerdeki üyeler Discord'da /ban ile banlanamaz; onları sadece panelden admin ya da
          owner banlayabilir (panelde ban zaten sadece admin ve owner'a açık).
        </p>
        <RolePicker
          value={protectedRoles}
          onChange={setProtectedRoles}
          roles={roles}
          disabled={!isOwner}
          emptyText="korumalı rol yok: /ban herkese kullanılabilir"
        />
      </Card>
      <Card title="Komutlar">
        <ul className="divide-y divide-border">
          {rows.map((c) => (
            <li key={c.name} className="flex flex-wrap items-start gap-3 py-3">
              <div className="w-52 shrink-0">
                <p className="flex items-center gap-2 font-mono text-sm">
                  /{c.name}
                  <Badge>{BOTS.find((b) => b.value === c.bot)?.label ?? c.bot}</Badge>
                </p>
                <p className="text-xs text-muted-foreground">{c.description}</p>
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap gap-4">
                  <Toggle
                    checked={c.enabled}
                    onChange={(v) => set(c.name, { enabled: v })}
                    label="açık"
                    disabled={!isOwner}
                  />
                  <Toggle
                    checked={c.roles !== null}
                    onChange={(v) => set(c.name, { roles: v ? [...defaults] : null })}
                    label="bu komut için ayrı roller"
                    disabled={!isOwner}
                  />
                </div>
                {c.roles === null ? (
                  <p className="text-xs text-muted-foreground">genel komut rolleri</p>
                ) : (
                  <RolePicker
                    value={c.roles}
                    onChange={(v) => set(c.name, { roles: v })}
                    roles={roles}
                    disabled={!isOwner}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {isOwner ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={save.busy}
            onClick={() => save.run(undefined)}
            className={primaryButtonClass}
          >
            Kaydet
          </button>
          <ActionResult msg={save.msg} />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Komut yetkilerini sadece owner değiştirebilir.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Rol panelleri

const STYLES: { value: string; label: string; color: string }[] = [
  { value: "secondary", label: "gri", color: "#4e5058" },
  { value: "primary", label: "mavi", color: "#5865f2" },
  { value: "success", label: "yeşil", color: "#248046" },
  { value: "danger", label: "kırmızı", color: "#da373c" },
];

const MESSAGE_KINDS = ["text", "announcement", "voice", "stage"];

/** Standart emoji olduğu gibi; özel emoji (<:ad:id>) Discord CDN'inden görsel olarak. */
function EmojiView({ raw }: { raw: string }) {
  const m = /^<(a?):\w+:(\d+)>$/.exec(raw.trim());
  if (!m) return <span>{raw}</span>;
  return (
    <img
      src={`https://cdn.discordapp.com/emojis/${m[2]}.${m[1] ? "gif" : "png"}?size=32`}
      alt=""
      className="inline h-4 w-4"
    />
  );
}

/** Panelin rol butonları (mesaj tasarımının altında görünür, 5'erli satırlar). */
function RoleButtonsPreview({ buttons }: { buttons: PanelButton[] }) {
  if (buttons.length === 0)
    return <p className="text-xs text-muted-foreground italic">Henüz rol butonu yok.</p>;
  const rows: PanelButton[][] = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(buttons.slice(i, i + 5));
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="flex max-w-md flex-wrap gap-2">
          {row.map((b) => (
            <span
              key={b.role_id}
              className="inline-flex h-8 items-center gap-1.5 rounded px-3 text-sm font-medium text-white"
              style={{
                backgroundColor: STYLES.find((s) => s.value === b.style)?.color ?? "#4e5058",
              }}
            >
              {b.emoji && <EmojiView raw={b.emoji} />}
              {b.label || "…"}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function RolePanels() {
  const meta = useMeta();
  const q = useQuery({
    queryKey: ["panel", "bot", "panels"],
    queryFn: () => api<{ panels: RolePanel[] }>("GET", "/bot/role-panels"),
  });
  const [editing, setEditing] = useState<RolePanel | "new" | null>(null);
  const close = useCallback(() => setEditing(null), []);
  const channelName = (id: string) => meta.data?.channels.find((c) => c.id === id)?.name ?? id;

  let list;
  if (q.error) list = <Notice error={q.error} />;
  else if (!q.data)
    list = <p className="py-8 text-center text-sm text-muted-foreground">Yükleniyor…</p>;
  else if (q.data.panels.length === 0)
    list = (
      <Notice empty="Henüz rol paneli yok. Yeni panel kur ya da Discord'da /rolpanel kullan." />
    );
  else
    list = (
      <div className="grid gap-4 lg:grid-cols-2">
        {q.data.panels.map((p) => (
          <Card
            key={p.id}
            title={p.title || "(başlıksız)"}
            action={
              <button type="button" onClick={() => setEditing(p)} className={smallButton}>
                düzenle
              </button>
            }
          >
            <p className="text-xs text-muted-foreground">
              #{channelName(p.channel_id)} · {p.buttons.length} rol · {p.created_by} ·{" "}
              {dateTime(p.updated_at)}
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {p.buttons.map((b) => (
                <Badge key={b.role_id}>
                  {b.emoji && <EmojiView raw={b.emoji} />}
                  {b.label}
                </Badge>
              ))}
            </div>
          </Card>
        ))}
      </div>
    );

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button type="button" onClick={() => setEditing("new")} className={primaryButtonClass}>
          <Plus className="h-4 w-4" /> Yeni rol paneli
        </button>
      </div>
      {list}
      <ReactionRoles />
      <Drawer
        open={editing !== null}
        onClose={close}
        title={editing === "new" ? "Yeni rol paneli" : "Rol panelini düzenle"}
      >
        {editing !== null && (
          <PanelEditor
            key={editing === "new" ? "new" : editing.id}
            panel={editing === "new" ? null : editing}
            onDone={close}
          />
        )}
      </Drawer>
    </div>
  );
}

/** Tasarım yoksa eski title/description/color'dan tek embed'li bir tasarım kurulur. */
function seedDesign(panel: RolePanel | null): Doc {
  if (panel?.design) return normalize(panel.design);
  const doc = emptyDoc();
  doc.embeds = [
    {
      ...newEmbed(),
      title: panel?.title ?? "",
      description: panel?.description ?? "",
      color: panel?.color ?? 0x5b2c6f,
    },
  ];
  return doc;
}

function PanelEditor({ panel, onDone }: { panel: RolePanel | null; onDone: () => void }) {
  const meta = useMeta();
  const botQ = useQuery({
    queryKey: ["panel", "bot"],
    queryFn: () => api<BotInfo>("GET", "/bot"),
  });
  const userBot = botQ.data?.bots.find((b) => b.bot === "user");
  const bot = { name: userBot?.name || "667 User", avatar: userBot?.avatar || null };
  const channels = (meta.data?.channels ?? []).filter((c) => MESSAGE_KINDS.includes(c.kind));
  const allRoles = meta.data?.roles ?? [];
  const roles = assignable(allRoles);
  const roleById = new Map(allRoles.map((r) => [r.id, r]));
  const [channel, setChannel] = useState(panel?.channel_id ?? "");
  const [design, setDesign] = useState<Doc>(() => seedDesign(panel));
  const [buttons, setButtons] = useState<PanelButton[]>(panel?.buttons ?? []);

  const body = () => ({ channel_id: channel, design, buttons });
  const save = usePanelAction(
    () =>
      panel
        ? api("PATCH", `/bot/role-panels/${panel.id}`, body())
        : api("POST", "/bot/role-panels", body()),
    { success: panel ? "Panel güncellendi" : "Panel gönderildi", onDone },
  );
  const remove = usePanelAction(() => api("DELETE", `/bot/role-panels/${panel?.id}`), {
    success: "Panel silindi",
    onDone,
  });

  const setButton = (i: number, patch: Partial<PanelButton>) =>
    setButtons((bs) => bs.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const move = (i: number, d: number) =>
    setButtons((bs) => {
      const a = bs[i];
      const b = bs[i + d];
      if (!a || !b) return bs;
      const next = [...bs];
      next[i] = b;
      next[i + d] = a;
      return next;
    });
  const used = new Set(buttons.map((b) => b.role_id));
  const addable = roles.filter((r) => !used.has(r.id));
  const designFilled =
    design.content.trim() !== "" ||
    (design.mode === "embed"
      ? design.embeds.some(
          (e) =>
            e.title.trim() ||
            e.description.trim() ||
            e.author_name.trim() ||
            e.thumbnail.trim() ||
            e.image.trim() ||
            e.fields.length > 0,
        )
      : design.blocks.some((b) =>
          b.kind === "text"
            ? b.text.trim() !== "" || !!b.image?.url.trim()
            : b.kind === "gallery"
              ? b.items.some((m) => m.url.trim() !== "")
              : false,
        ));
  const ready = !!channel && buttons.length > 0 && designFilled;

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <select
          aria-label="Kanal"
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          className={`${selectClass} w-full`}
        >
          <option value="">Panelin gönderileceği kanal…</option>
          {channels.map((c) => (
            <option key={c.id} value={c.id}>
              #{c.name}
            </option>
          ))}
        </select>
        <Segmented
          value={design.mode}
          options={[
            { value: "embed", label: "Klasik embed" },
            { value: "blocks", label: "Blok düzeni" },
          ]}
          onChange={(mode) => setDesign({ ...design, mode })}
          label="Mesaj biçimi"
        />
        {design.mode === "embed" ? (
          <ClassicEditor doc={design} onChange={setDesign} vars={false} noButtons />
        ) : (
          <BlocksEditor doc={design} onChange={setDesign} vars={false} noButtons />
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">
          Butonlar <span className="text-xs text-muted-foreground">({buttons.length}/25)</span>
        </h3>
        {buttons.map((b, i) => {
          const r = roleById.get(b.role_id);
          return (
            <div
              key={b.role_id}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-2"
            >
              <span className="w-28 truncate text-sm" style={{ color: roleHex(r?.color) }}>
                @{r?.name ?? b.role_id}
              </span>
              <input
                value={b.label}
                onChange={(e) => setButton(i, { label: e.target.value })}
                maxLength={80}
                placeholder="buton yazısı"
                aria-label="Buton yazısı"
                className={`${inputClass} w-auto min-w-32 flex-1`}
              />
              <input
                value={b.emoji ?? ""}
                onChange={(e) => setButton(i, { emoji: e.target.value || null })}
                placeholder="emoji"
                aria-label="Emoji"
                className={`${inputClass} w-24`}
              />
              <select
                aria-label="Renk"
                value={b.style}
                onChange={(e) => setButton(i, { style: e.target.value })}
                className={selectClass}
              >
                {STYLES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
              <span className="flex">
                <button
                  type="button"
                  aria-label="Yukarı"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  className={`${smallButton} disabled:opacity-30`}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Aşağı"
                  disabled={i === buttons.length - 1}
                  onClick={() => move(i, 1)}
                  className={`${smallButton} disabled:opacity-30`}
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Kaldır"
                  onClick={() => setButtons((bs) => bs.filter((_, j) => j !== i))}
                  className={`${smallButton} hover:text-destructive`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
          );
        })}
        {buttons.length < 25 && addable.length > 0 && (
          <select
            aria-label="Rol ekle"
            value=""
            onChange={(e) => {
              const r = roleById.get(e.target.value);
              if (r)
                setButtons((bs) => [
                  ...bs,
                  { role_id: r.id, label: r.name, emoji: null, style: "secondary" },
                ]);
            }}
            className={selectClass}
          >
            <option value="">+ rol ekle…</option>
            {addable.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
        <p className="text-xs text-muted-foreground">
          Emoji: standart emoji ya da sunucunun özel emojisi (&lt;:ad:id&gt;). Yetkili roller
          (yönetim, ban, mesaj yönetme gibi) panelden dağıtılamaz.
        </p>
      </section>

      <section className="space-y-2">
        <p className="text-xs text-muted-foreground">Önizleme</p>
        <MessagePreview doc={design} meta={meta.data} bot={bot} />
        <RoleButtonsPreview buttons={buttons} />
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={save.busy || !ready}
          onClick={() => save.run(undefined)}
          className={primaryButtonClass}
        >
          {panel ? "Güncelle" : "Gönder"}
        </button>
        {panel && (
          <ConfirmButton
            label="Paneli sil"
            confirmText="Panel ve Discord'daki mesajı silinsin mi?"
            busy={remove.busy}
            onConfirm={() => remove.run(undefined)}
          />
        )}
        <ActionResult msg={save.msg ?? remove.msg} />
      </div>
    </div>
  );
}

function ReactionRoles() {
  const meta = useMeta();
  const q = useQuery({
    queryKey: ["panel", "bot", "reactions"],
    queryFn: () => api<{ items: ReactionRow[] }>("GET", "/bot/reaction-roles"),
  });
  const channelName = (id: string) => meta.data?.channels.find((c) => c.id === id)?.name ?? id;
  const role = (id: string) => meta.data?.roles.find((r) => r.id === id);

  let body;
  if (q.error) body = <Notice error={q.error} />;
  else if (!q.data) body = null;
  else if (q.data.items.length === 0) body = <Notice empty="Tepki rolü yok" />;
  else
    body = (
      <ul className="divide-y divide-border">
        {q.data.items.map((r) => (
          <ReactionItem
            key={`${r.message_id}:${r.emoji_key}`}
            item={r}
            channel={channelName(r.channel_id)}
            role={role(r.role_id)}
          />
        ))}
      </ul>
    );

  return (
    <Card title="Tepki rolleri">
      <p className="mb-3 text-xs text-muted-foreground">
        Discord'da /roltepki ile eklenir: mesajdaki emojiye tepki veren rolü alır, tepkisini
        kaldıran bırakır.
      </p>
      {body}
    </Card>
  );
}

function ReactionItem({
  item,
  channel,
  role,
}: {
  item: ReactionRow;
  channel: string;
  role: RoleMeta | undefined;
}) {
  const remove = usePanelAction(
    () =>
      api("DELETE", `/bot/reaction-roles/${item.message_id}/${encodeURIComponent(item.emoji_key)}`),
    { success: "Kaldırıldı" },
  );
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <span className="w-8 text-center">
        <EmojiView raw={item.emoji} />
      </span>
      <span className="min-w-0 flex-1">
        <span style={{ color: roleHex(role?.color) }}>@{role?.name ?? item.role_id}</span>{" "}
        <span className="text-xs text-muted-foreground">
          #{channel} · mesaj {item.message_id} · {item.created_by}
        </span>
      </span>
      <ConfirmButton
        label="kaldır"
        confirmText="Eşleşme kaldırılsın mı?"
        busy={remove.busy}
        onConfirm={() => remove.run(undefined)}
      />
      <ActionResult msg={remove.msg} />
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// Terminal logu

interface LogRun {
  run: number;
  started_at: number;
  last_at: number;
  lines: number;
  /** Kapanış satırı yazıldı mı? Yazılmadıysa süreç çöktü ya da öldürüldü. */
  clean_exit: boolean;
  current: boolean;
}

interface LogPage {
  run: number;
  current_run: number;
  lines: LogLine[];
  more_before: boolean;
}

type RunLine = LogLine & { run: number };

/** Ekranda tutulan en çok satır */
const MAX_LINES = 10000;
const PAGE = 2000;

const LEVEL_TONE: Record<string, string> = {
  error: "text-destructive",
  warn: "text-amber-400",
  info: "text-accent",
};

const timeFmt = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const runFmt = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

type LevelFilter = "all" | "warn" | "error";
type LinkState = "connecting" | "live" | "polling" | "closed" | "archive";

const byRunSeq = (a: RunLine, b: RunLine) => a.run - b.run || a.seq - b.seq;

function runLabel(r: LogRun): string {
  if (r.current) return `Şu anki çalışma · ${runFmt.format(r.started_at)}'den beri`;
  const end = r.clean_exit ? "düzgün kapandı" : "beklenmedik şekilde bitti";
  return `${runFmt.format(r.started_at)} → ${runFmt.format(r.last_at)} · ${r.lines} satır · ${end}`;
}

function TerminalTab() {
  const [bot, setBot] = useState<BotKey>("panel");
  return (
    <div className="space-y-3">
      <Segmented value={bot} options={BOTS} onChange={setBot} label="Hangi botun logu" />
      <Terminal key={bot} bot={bot} />
    </div>
  );
}

function Terminal({ bot }: { bot: BotKey }) {
  const [runs, setRuns] = useState<LogRun[]>([]);
  /** null: şu anki çalışma (canlı) */
  const [selected, setSelected] = useState<number | null>(null);
  const [lines, setLines] = useState<RunLine[]>([]);
  const [moreBefore, setMoreBefore] = useState(false);
  const [link, setLink] = useState<LinkState>("connecting");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [level, setLevel] = useState<LevelFilter>("all");
  const [search, setSearch] = useState("");
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  /** Ekrandaki en eski çalışmanın kimliği ("daha eski satırlar" onun için yüklenir) */
  const firstRun = useRef<number | null>(null);

  const loadRuns = useCallback(() => {
    api<{ runs: LogRun[] }>("GET", `/bot/logs/runs?bot=${bot}`, undefined, { background: true })
      .then((r) => setRuns(r.runs))
      .catch(() => {});
  }, [bot]);

  const merge = useCallback((run: number, incoming: LogLine[]) => {
    if (incoming.length === 0) return;
    setLines((prev) => {
      const byKey = new Map(prev.map((l) => [`${l.run}:${l.seq}`, l]));
      for (const l of incoming) byKey.set(`${run}:${l.seq}`, { ...l, run });
      return [...byKey.values()].sort(byRunSeq).slice(-MAX_LINES);
    });
  }, []);

  useEffect(loadRuns, [loadRuns]);

  // Geçmiş bir çalışma: bir kez yüklenir.
  useEffect(() => {
    if (selected === null) return;
    let alive = true;
    setLines([]);
    setMoreBefore(false);
    setLink("archive");
    firstRun.current = selected;
    api<LogPage>("GET", `/bot/logs?bot=${bot}&run=${selected}&limit=${PAGE}`, undefined, {
      background: true,
    })
      .then((r) => {
        if (!alive) return;
        merge(selected, r.lines);
        setMoreBefore(r.more_before);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [selected, merge, bot]);

  // Şu anki çalışma: canlı akış. Akış açılamazsa (aradaki bir vekil tamponluyorsa) 2,5 sn'de bir
  // yeni satırlar sorgulanır. Bot yeniden başlarsa eski çalışmanın son satırları tamamlanır, ekran
  // ayraçla yeni çalışmaya devam eder.
  useEffect(() => {
    if (selected !== null) return;
    const ctrl = new AbortController();
    let alive = true;
    let run: number | null = null;
    let lastSeq = 0;
    let streaming = false;
    let busy = false;
    let again = false;
    setLines([]);
    setMoreBefore(false);
    setLink("connecting");
    firstRun.current = null;

    const take = (r: number, page: LogLine[]) => {
      merge(r, page);
      for (const l of page) if (r === run && l.seq > lastSeq) lastSeq = l.seq;
    };

    const get = (query: string) =>
      api<LogPage>("GET", `/bot/logs?bot=${bot}&${query}`, undefined, { background: true });

    /** Yeni çalışmaya geç: öncekinin kalan satırlarını al, yenisinin son satırlarını yükle. */
    const switchTo = async (next: number) => {
      const old = run;
      const oldLast = lastSeq;
      run = next;
      lastSeq = 0;
      if (old !== null) {
        const rest = await get(`run=${old}&after=${oldLast}&limit=5000`);
        merge(old, rest.lines);
      }
      const page = await get(`run=${next}&limit=${PAGE}`);
      if (firstRun.current === null) {
        firstRun.current = next;
        setMoreBefore(page.more_before);
      }
      take(next, page.lines);
      loadRuns();
    };

    /** Bilinen son satırdan sonrasını çeker (akış yokken ya da akış yeniden açılınca aradaki boşluk). */
    const catchUp = async () => {
      if (!alive) return;
      // Sürerken gelen istek kaybolmasın (akış açılırken aradaki satırlar): bitince bir tur daha.
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        if (run === null) {
          const page = await get(`limit=1`);
          await switchTo(page.current_run);
        } else {
          const page = await get(`run=${run}&after=${lastSeq}&limit=5000`);
          take(run, page.lines);
          if (page.current_run !== run) await switchTo(page.current_run);
        }
        if (!streaming && alive) setLink("polling");
      } catch {
        if (!streaming && alive) setLink("closed");
      } finally {
        busy = false;
        if (again) {
          again = false;
          void catchUp();
        }
      }
    };

    void catchUp();
    const poller = setInterval(() => {
      if (!streaming) void catchUp();
    }, 2500);

    void (async () => {
      while (alive) {
        try {
          await streamSse<LogLine | { type: "hello"; run: number; seq: number }>(
            `/bot/logs/stream?bot=${bot}`,
            (ev) => {
              if (!ev || typeof ev !== "object") return;
              if ("type" in ev) {
                streaming = true;
                setLink("live");
                if (ev.run !== run || ev.seq > lastSeq) void catchUp();
                return;
              }
              if ("seq" in ev && run !== null) take(run, [ev]);
            },
            ctrl.signal,
            () => {},
          );
        } catch {
          // Ağ hatası: birazdan yeniden denenir.
        }
        streaming = false;
        if (!alive) break;
        setLink("closed");
        await new Promise((r) => setTimeout(r, 3000));
      }
    })();

    return () => {
      alive = false;
      clearInterval(poller);
      ctrl.abort();
    };
  }, [selected, merge, loadRuns, bot]);

  const loadOlder = async () => {
    const run = firstRun.current;
    const oldest = lines.find((l) => l.run === run);
    if (run === null || !oldest) return;
    setFollow(false);
    setLoadingOlder(true);
    try {
      const r = await api<LogPage>(
        "GET",
        `/bot/logs?bot=${bot}&run=${run}&before=${oldest.seq}&limit=${PAGE}`,
      );
      merge(run, r.lines);
      setMoreBefore(r.more_before);
    } catch {
      // Sonraki denemede tekrar
    } finally {
      setLoadingOlder(false);
    }
  };

  const needle = search.trim().toLowerCase();
  const shown = lines.filter(
    (l) =>
      (level === "all" || l.level === "error" || (level === "warn" && l.level === "warn")) &&
      (!needle || `${l.target} ${l.text}`.toLowerCase().includes(needle)),
  );

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown.length, follow]);

  const onScroll = () => {
    const el = box.current;
    if (el && follow && el.scrollHeight - el.scrollTop - el.clientHeight > 40) setFollow(false);
  };

  const download = () => {
    const text = shown
      .map(
        (l) =>
          `${new Date(l.at).toISOString()} ${l.level.toUpperCase().padEnd(5)} ${l.target}: ${l.text}`,
      )
      .join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `667-${bot}-log-${firstRun.current ?? "canli"}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const linkText: Record<LinkState, string> = {
    connecting: "bağlanıyor…",
    live: "canlı",
    polling: "canlı (2,5 sn'de bir yenileniyor)",
    closed: "bağlantı koptu, yeniden deneniyor…",
    archive: "kayıt",
  };

  return (
    <Card
      title="Terminal logu"
      action={<span className="text-xs text-muted-foreground">{linkText[link]}</span>}
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <select
          aria-label="Çalışma"
          value={selected ?? ""}
          onChange={(e) => {
            setFollow(true);
            setSelected(e.target.value ? Number(e.target.value) : null);
            loadRuns();
          }}
          className={`${selectClass} max-w-full`}
        >
          {runs.length === 0 && <option value="">Şu anki çalışma</option>}
          {runs.map((r) => (
            <option key={r.run} value={r.current ? "" : r.run}>
              {runLabel(r)}
            </option>
          ))}
        </select>
        <Segmented
          value={level}
          onChange={setLevel}
          label="Seviye"
          options={[
            { value: "all", label: "tümü" },
            { value: "warn", label: "uyarı ve hata" },
            { value: "error", label: "hata" },
          ]}
        />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ara"
          aria-label="Logda ara"
          className={`${inputClass} max-w-56`}
        />
        <Toggle checked={follow} onChange={setFollow} label="en alta kaydır" />
        <button
          type="button"
          onClick={download}
          disabled={shown.length === 0}
          className={smallButton}
        >
          indir
        </button>
        <span className="ml-auto text-xs text-muted-foreground">
          {shown.length} / {lines.length} satır
        </span>
      </div>
      <div
        ref={box}
        onScroll={onScroll}
        className="h-[60vh] overflow-auto rounded-lg border border-border bg-black/60 p-3 font-mono text-[11px] leading-relaxed"
      >
        {moreBefore && (
          <button
            type="button"
            onClick={() => void loadOlder()}
            disabled={loadingOlder}
            className={`${smallButton} mb-2`}
          >
            {loadingOlder ? "yükleniyor…" : "daha eski satırları yükle"}
          </button>
        )}
        {shown.length === 0 ? (
          <p className="text-muted-foreground">Kayıt yok</p>
        ) : (
          shown.map((l, i) => (
            <div key={`${l.run}:${l.seq}`}>
              {i > 0 && shown[i - 1]?.run !== l.run && (
                <div className="my-2 border-t border-border pt-2 text-muted-foreground">
                  ── bot yeniden başladı ({runFmt.format(l.run)}) ──
                </div>
              )}
              <div className="break-all whitespace-pre-wrap">
                <span className="text-muted-foreground">{timeFmt.format(l.at)} </span>
                <span className={`uppercase ${LEVEL_TONE[l.level] ?? "text-muted-foreground"}`}>
                  {l.level.padEnd(5)}{" "}
                </span>
                <span className="text-muted-foreground/70">{l.target}: </span>
                <span>{l.text}</span>
              </div>
            </div>
          ))
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Botun açılışından kapanışına kadar her satır kaydedilir: açılış adımları, Discord olayları
        (mesaj, üye, ses), komutlar, panel işlemleri ve API istekleri, uyarılar, hatalar ve kapanış.
        Önceki çalışmalar 14 gün saklanır. Konteynerin kendi çıktısı sunucuda{" "}
        <code>docker compose logs</code> ile görülür.
      </p>
    </Card>
  );
}
