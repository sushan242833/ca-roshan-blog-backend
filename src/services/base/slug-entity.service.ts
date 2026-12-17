import { Model, ModelStatic, Op, Transaction } from "sequelize";
import { sequelize } from "@models/index";
import { ConflictError, NotFoundError } from "@errors/http-error";
import { slugify } from "@utils/index";
import { uniqueSlug } from "@utils/unique-slug";

export interface SlugEntityAttributes {
  id: string;
  name: string;
  slug: string;
}

export interface SlugEntityCreateDto {
  name: string;
  slug?: string;
  description?: string | null;
}

export interface SlugEntityUpdateDto {
  name?: string;
  slug?: string;
  description?: string | null;
}

/**
 * Shared CRUD + unique-slug logic for simple name/slug entities
 * (e.g. Category, Tag). Subclasses add entity-specific read methods.
 */
export class SlugEntityService<TModel extends Model & SlugEntityAttributes> {
  constructor(
    private readonly model: ModelStatic<TModel>,
    private readonly entityName: string,
  ) {}

  protected async generateUniqueSlug(
    name: string,
    transaction: Transaction,
  ): Promise<string> {
    // Categories and tags number duplicates from -1 (unlike posts and notices).
    return uniqueSlug(
      slugify(name, this.entityName.toLowerCase()),
      async (slug) =>
        Boolean(await this.model.findOne({ where: { slug } as any, transaction })),
      1,
    );
  }

  async create(dto: SlugEntityCreateDto): Promise<TModel> {
    return sequelize.transaction(async (t) => {
      const slug = dto.slug
        ? slugify(dto.slug, this.entityName.toLowerCase())
        : await this.generateUniqueSlug(dto.name, t);
      const existing = await this.model.findOne({
        where: { slug } as any,
        transaction: t,
      });
      if (existing)
        throw new ConflictError(`${this.entityName} slug already exists.`);
      const entity = await this.model.create(
        {
          name: dto.name,
          slug,
          // Only pass description through when the caller supplied it, so
          // entities without a description column (e.g. Tag) are unaffected.
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
        } as any,
        { transaction: t },
      );
      return entity;
    });
  }

  async update(id: string, dto: SlugEntityUpdateDto): Promise<TModel> {
    return sequelize.transaction(async (t) => {
      const entity = await this.model.findByPk(id, { transaction: t });
      if (!entity) throw new NotFoundError(`${this.entityName} not found.`);
      if (dto.name) entity.name = dto.name;
      if (dto.description !== undefined) {
        (entity as any).description = dto.description;
      }
      if (dto.slug) {
        const newSlug = slugify(dto.slug, this.entityName.toLowerCase());
        const existing = await this.model.findOne({
          where: { slug: newSlug, id: { [Op.ne]: id } } as any,
          transaction: t,
        });
        if (existing)
          throw new ConflictError(`${this.entityName} slug already exists.`);
        entity.slug = newSlug;
      }
      await entity.save({ transaction: t });
      return entity;
    });
  }

  async delete(id: string): Promise<boolean> {
    return sequelize.transaction(async (t) => {
      const entity = await this.model.findByPk(id, { transaction: t });
      if (!entity) throw new NotFoundError(`${this.entityName} not found.`);
      await entity.destroy({ transaction: t });
      return true;
    });
  }
}

export default SlugEntityService;
