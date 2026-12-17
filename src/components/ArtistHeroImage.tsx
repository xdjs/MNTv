import { motion, useScroll, useTransform } from "framer-motion";
import RemoteImage from "@/components/RemoteImage";

/** Artist header photo: sharp when the page opens, blurring and dimming as
 *  the listener scrolls down so the content below takes over. */
export default function ArtistHeroImage({ src, alt }: { src: string | undefined; alt: string }) {
  const { scrollY } = useScroll();
  const filter = useTransform(scrollY, [0, 240], ["blur(0px) brightness(0.75)", "blur(8px) brightness(0.4)"]);
  const scale = useTransform(scrollY, [0, 240], [1, 1.1]);
  return (
    <motion.div className="h-full w-full" style={{ filter, scale }}>
      <RemoteImage src={src} alt={alt} eager className="h-full w-full object-cover" />
    </motion.div>
  );
}
