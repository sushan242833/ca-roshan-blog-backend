import sequelize from "@config/config";
import { Admin } from "./admin.model";
import { Post } from "./post.model";
import { Category } from "./category.model";
import { Tag } from "./tag.model";
import { Subscriber } from "./subscriber.model";
import { NewsletterLog } from "./newsletter-log.model";
import { PostCategory } from "./post-category.model";
import { PostTag } from "./post-tag.model";
import { PostChapter } from "./post-chapter.model";
import { AuditLog } from "./audit-log.model";
import { Media } from "@modules/media/media.model";
import { Notice } from "@modules/notices/notice.model";
import { NoticeAuthority } from "@modules/notices/notice-authority.model";
import { NoticeAttachment } from "@modules/notices/notice-attachment.model";
import { Reader } from "@modules/readers/reader.model";
import { ReaderSession } from "@modules/readers/reader-session.model";
import { PostRead } from "@modules/readers/post-read.model";

const models = [
  Admin,
  Post,
  Category,
  Tag,
  Subscriber,
  NewsletterLog,
  PostCategory,
  PostTag,
  PostChapter,
  AuditLog,
  Media,
  NoticeAuthority,
  Notice,
  NoticeAttachment,
  Reader,
  ReaderSession,
  PostRead,
];

export function registerModels(instance = sequelize) {
  instance.addModels(models);
}

export {
  sequelize,
  Admin,
  Post,
  Category,
  Tag,
  Subscriber,
  NewsletterLog,
  PostCategory,
  PostTag,
  PostChapter,
  AuditLog,
  Media,
  NoticeAuthority,
  Notice,
  NoticeAttachment,
  Reader,
  ReaderSession,
  PostRead,
};
