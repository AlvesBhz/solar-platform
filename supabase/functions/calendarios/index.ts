// Entrada da função no Supabase. Usa a chave de serviço que o próprio Supabase injeta (SUPABASE_SERVICE_ROLE_KEY):
// ela nunca aparece no site nem no GitHub. Chamada sem login (verify_jwt desligado): o Booking/Airbnb lê o calendário só com o código secreto
// do link, e o agendador do banco chama o POST sem dado nenhum; "forçar" exige o login do ADMIN, conferido aqui.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { criarHandler } from "./handler.ts";

const url = Deno.env.get("SUPABASE_URL")!;
const banco = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: "SE" }, auth: { persistSession: false } });

Deno.serve(criarHandler(banco, {
  origensPermitidas: (Deno.env.get("ALLOWED_ORIGINS") ?? "https://alvesbhz.github.io").split(",").map((s) => s.trim()),
  buscar: (u, init) => fetch(u, init),
  ehAdmin: async (autorizacao) => {
    const quem = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { db: { schema: "SE" }, auth: { persistSession: false }, global: { headers: { Authorization: autorizacao } } });
    const { data, error } = await quem.rpc("prc_sou_admin");
    return !error && data === true;
  },
}));
