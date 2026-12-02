import { EditorialMotion } from "./editorial-motion";
import { ActiveCampaigns } from "@/components/active-campaigns";
import { createClient } from "@/lib/supabase/server";

type Section = {
  id: string;
  section_key: string;
  section_type: string;
  eyebrow: string | null;
  title: string | null;
  body: string | null;
  primary_cta_label: string | null;
  primary_cta_href: string | null;
  secondary_cta_label: string | null;
  secondary_cta_href: string | null;
  media_path: string | null;
  theme: string;
  is_enabled: boolean;
  sort_order: number;
  status: string;
  scheduled_publish_at: string | null;
};

type Campaign = {
  id: string;
  title: string;
  message: string | null;
  cta_label: string | null;
  cta_href: string | null;
  campaign_type: string;
  media_path: string | null;
  ends_at: string | null;
  show_countdown: boolean;
  discount_type: string | null;
  discount_value: number | null;
};

type HomeProduct = {
  id: string;
  slug: string;
  name: string;
  price: string;
  priceValue: number;
  category: string;
  colors: string[];
  availability: string;
  tone: "brown" | "green" | "ivory" | "black";
  imageUrl: string | null;
  badge: string | null;
};

type DbClient = Awaited<ReturnType<typeof createClient>>;

function toneFor(value: string): HomeProduct["tone"] {
  const normalized = value.toLowerCase();
  if (normalized.includes("green")) return "green";
  if (normalized.includes("brown") || normalized.includes("tan")) return "brown";
  if (normalized.includes("black")) return "black";
  return "ivory";
}

/**
 * Public storefront reads must use the publishable-key client so PostgREST
 * evaluates the existing anon/authenticated RLS policies. Do not fall back
 * to the service-role/secret client here: that path caused the production
 * PGRST303 JWT-issued-in-the-future failure and bypasses RLS unnecessarily.
 */
async function getPublicStorefrontClient(): Promise<DbClient | null> {
  try {
    return await createClient();
  } catch (error) {
    console.error("Storefront public Supabase client unavailable.", error);
    return null;
  }
}

export default async function StorefrontHome() {
  const supabase = await getPublicStorefrontClient();
  const now = new Date();

  if (!supabase) {
    return (
      <>
        <ActiveCampaigns campaigns={[]} />
        <EditorialMotion
          sections={[]}
          logoUrl="/brand/zorah-logo.webp"
          products={[]}
        />
      </>
    );
  }

  try {
    const [
      sectionsResult,
      campaignsResult,
      productsResult,
      brandingResult,
    ] = await Promise.all([
      supabase
        .from("landing_sections")
        .select(
          "id,section_key,section_type,eyebrow,title,body,primary_cta_label,primary_cta_href,secondary_cta_label,secondary_cta_href,media_path,theme,is_enabled,sort_order,status,scheduled_publish_at",
        )
        .eq("status", "published")
        .eq("is_enabled", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),

      supabase
        .from("campaigns")
        .select(
          "id,title,message,cta_label,cta_href,campaign_type,media_path,ends_at,show_countdown,discount_type,discount_value,starts_at",
        )
        .eq("status", "live")
        .in("placement", ["landing", "both"])
        .order("priority", { ascending: false })
        .limit(10),

      supabase
        .from("products")
        .select(
          "id,slug,name,base_price,currency,badge,is_featured,category:categories(name),variants:product_variants(color_name,stock_quantity,is_available,price),images:product_images(storage_path,alt_text,is_primary,sort_order)",
        )
        .eq("status", "published")
        .order("is_featured", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(8),

      // This narrowly scoped RPC exposes only the public logo object's path.
      // If the additive migration has not yet been applied, retain the local
      // brand asset fallback rather than querying the staff-only settings table.
      supabase.rpc("get_public_storefront_logo"),
    ]);

    if (sectionsResult.error) {
      console.error("Storefront landing sections query failed", sectionsResult.error);
    }
    if (campaignsResult.error) {
      console.error("Storefront campaigns query failed", campaignsResult.error);
    }
    if (productsResult.error) {
      console.error("Storefront products query failed", productsResult.error);
    }
    if (brandingResult.error && brandingResult.error.code !== "PGRST202") {
      console.warn("Public storefront logo lookup unavailable; using fallback.", brandingResult.error);
    }

    const sections = ((sectionsResult.data ?? []) as Section[]).filter(
      (section) =>
        !section.scheduled_publish_at ||
        new Date(section.scheduled_publish_at).getTime() <= now.getTime(),
    );

    const publicMediaUrl = (path: string | null) => {
      if (!path) return null;
      if (/^https?:\/\//i.test(path) || path.startsWith("/")) return path;
      return supabase.storage.from("landing-media").getPublicUrl(path).data.publicUrl || null;
    };

    const media = Object.fromEntries(
      sections.map((section) => [section.section_key, publicMediaUrl(section.media_path)]),
    );

    const logoPath = (brandingResult.data as string | null) ?? null;
    const configuredLogo = logoPath
      ? supabase.storage.from("brand-assets").getPublicUrl(logoPath).data.publicUrl
      : null;
    const logo = configuredLogo || media["site-logo"] || "/brand/zorah-logo.webp";

    // product-media is a private bucket, but Supabase Storage has a public
    // SELECT policy limited to image objects attached to published products.
    // A publishable-key client can therefore mint short-lived signed URLs
    // without using a database-bypassing service-role/secret key.
    const signedProductImageUrl = async (path: string | null, expiresIn: number) => {
      if (!path) return null;
      if (/^https?:\/\//i.test(path) || path.startsWith("/")) return path;

      const { data, error } = await supabase.storage
        .from("product-media")
        .createSignedUrl(path, expiresIn);

      if (error) {
        console.warn("Public published-product image signing failed.", {
          path,
          message: error.message,
        });
        return null;
      }

      return data.signedUrl;
    };

    const activeCampaigns: Campaign[] = await Promise.all(
      ((campaignsResult.data ?? []) as Array<Campaign & { starts_at: string | null }>)
        .filter((campaign) => {
          const starts = campaign.starts_at
            ? new Date(campaign.starts_at).getTime()
            : -Infinity;
          const ends = campaign.ends_at
            ? new Date(campaign.ends_at).getTime()
            : Infinity;
          return starts <= now.getTime() && ends > now.getTime();
        })
        .map(async (campaign) => ({
          ...campaign,
          media_path: publicMediaUrl(campaign.media_path),
        })),
    );

    const homeProducts: HomeProduct[] = await Promise.all(
      ((productsResult.data ?? []) as Array<Record<string, any>>).map(async (product) => {
        const variants = (product.variants ?? []) as Array<{
          color_name: string | null;
          stock_quantity: number;
          is_available: boolean;
          price: number | null;
        }>;
        const images = (product.images ?? []) as Array<{
          storage_path: string;
          alt_text: string;
          is_primary: boolean;
          sort_order: number;
        }>;
        const primaryImage = [...images].sort(
          (left, right) =>
            Number(right.is_primary) - Number(left.is_primary) ||
            left.sort_order - right.sort_order,
        )[0];

        const category = Array.isArray(product.category)
          ? product.category[0]?.name ?? "Handbags"
          : (product.category as { name?: string } | null)?.name ?? "Handbags";
        const colors = [
          ...new Set(
            variants
              .map((variant) => variant.color_name)
              .filter((color): color is string => Boolean(color)),
          ),
        ];
        const price =
          variants.find((variant) => variant.price != null)?.price ??
          Number(product.base_price);
        const available =
          variants.some((variant) => variant.is_available && variant.stock_quantity > 0) ||
          variants.length === 0;

        return {
          id: product.id,
          slug: product.slug,
          name: product.name,
          price: `${product.currency} ${price.toLocaleString("en-NG")}`,
          priceValue: price,
          category,
          colors: colors.length ? colors : ["Default"],
          availability: available ? "In stock" : "Made to order",
          tone: toneFor(colors[0] ?? category),
          imageUrl: await signedProductImageUrl(primaryImage?.storage_path ?? null, 3600),
          badge: product.badge ?? null,
        };
      }),
    );

    return (
      <>
        <ActiveCampaigns campaigns={activeCampaigns} />
        <EditorialMotion
          sections={sections.map((section) => ({
            ...section,
            media_url: media[section.section_key] ?? null,
          }))}
          logoUrl={logo}
          products={homeProducts}
        />
      </>
    );
  } catch (error) {
    console.error("Storefront homepage data load failed; rendering safe fallback.", error);
    return (
      <>
        <ActiveCampaigns campaigns={[]} />
        <EditorialMotion
          sections={[]}
          logoUrl="/brand/zorah-logo.webp"
          products={[]}
        />
      </>
    );
  }
}
