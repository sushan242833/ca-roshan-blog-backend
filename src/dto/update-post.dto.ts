import { PostStatus } from "@models/post.model";

export interface UpdatePostDto {
  title?: string;
  content?: string;
  slug?: string;
  excerpt?: string | null;
  featuredImageId?: string | null;
  categoryId?: string | null;
  metaTitle?: string | null;
  metaDescription?: string | null;
  pdfUrl?: string | null;
  pdfLabel?: string | null;
  showFeaturedImage?: boolean;
  showInHero?: boolean;
  // "Requires login". Stored whatever FEATURE_FLAG_READER_LOGIN says; only
  // enforced while the flag is on.
  requiresLogin?: boolean;
  status?: PostStatus;
  featured?: boolean;
  categoryIds?: string[];
  tagIds?: string[];
  published?: boolean;
}

export default UpdatePostDto;
