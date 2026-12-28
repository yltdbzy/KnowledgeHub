export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      article_tags: {
        Row: {
          article_id: string
          tag_id: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          tag_id: string
        }
        Update: {
          article_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "article_tags_article_id_fkey"
            columns: ["article_id"]
            referencedRelation: "articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "article_tags_tag_id_fkey"
            columns: ["tag_id"]
            referencedRelation: "tag_stats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "article_tags_tag_id_fkey"
            columns: ["tag_id"]
            referencedRelation: "tags"
            referencedColumns: ["id"]
          },
        ]
      }
      article_views: {
        Row: {
          article_id: string
          viewed_at: string
          viewer_id: string | null
          visitor_key: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          viewed_at?: string
          viewer_id?: string | null
          visitor_key: string
        }
        Update: {
          article_id?: string
          viewed_at?: string
          viewer_id?: string | null
          visitor_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "article_views_article_id_fkey"
            columns: ["article_id"]
            referencedRelation: "articles"
            referencedColumns: ["id"]
          },
        ]
      }
      article_revisions: {
        Row: {
          article_id: string
          content: string
          created_at: string
          editor_id: string | null
          editor_name: string
          id: string
          status: string
          summary: string
          title: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          content?: string
          created_at?: string
          editor_id?: string | null
          editor_name?: string
          id?: string
          status?: string
          summary?: string
          title: string
        }
        Update: {
          article_id?: string
          content?: string
          created_at?: string
          editor_id?: string | null
          editor_name?: string
          id?: string
          status?: string
          summary?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "article_revisions_article_id_fkey"
            columns: ["article_id"]
            referencedRelation: "articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "article_revisions_editor_id_fkey"
            columns: ["editor_id"]
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      articles: {
        Row: {
          author_id: string
          author_name: string
          category_id: string | null
          comment_count: number
          content: string
          cover_url: string | null
          created_at: string
          favorite_count: number
          id: string
          is_removed: boolean
          like_count: number
          published_at: string | null
          status: string
          summary: string
          title: string
          updated_at: string
          view_count: number
        }
        ComputedFields: never
        Insert: {
          author_id?: string
          author_name?: string
          category_id?: string | null
          comment_count?: number
          content?: string
          cover_url?: string | null
          created_at?: string
          favorite_count?: number
          id?: string
          is_removed?: boolean
          like_count?: number
          published_at?: string | null
          status?: string
          summary?: string
          title: string
          updated_at?: string
          view_count?: number
        }
        Update: {
          author_id?: string
          author_name?: string
          category_id?: string | null
          comment_count?: number
          content?: string
          cover_url?: string | null
          created_at?: string
          favorite_count?: number
          id?: string
          is_removed?: boolean
          like_count?: number
          published_at?: string | null
          status?: string
          summary?: string
          title?: string
          updated_at?: string
          view_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "articles_author_id_fkey"
            columns: ["author_id"]
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "articles_category_id_fkey"
            columns: ["category_id"]
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "articles_category_id_fkey"
            columns: ["category_id"]
            referencedRelation: "category_stats"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          created_at: string
          id: string
          name: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          sort_order?: number
        }
        Relationships: []
      }
      comments: {
        Row: {
          article_id: string
          author_name: string
          content: string
          created_at: string
          id: string
          is_hidden: boolean
          is_ai: boolean
          parent_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          article_id: string
          author_name?: string
          content: string
          created_at?: string
          id?: string
          is_hidden?: boolean
          is_ai?: boolean
          parent_id?: string | null
          user_id?: string
        }
        Update: {
          article_id?: string
          author_name?: string
          content?: string
          created_at?: string
          id?: string
          is_hidden?: boolean
          is_ai?: boolean
          parent_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comments_article_id_fkey"
            columns: ["article_id"]
            referencedRelation: "articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_user_id_fkey"
            columns: ["user_id"]
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      device_quota_log: {
        Row: {
          created_at: string
          device_id: string
          id: number
          kind: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_id: string
          id?: number
          kind: string
        }
        Update: {
          created_at?: string
          device_id?: string
          id?: number
          kind?: string
        }
        Relationships: []
      }
      favorites: {
        Row: {
          article_id: string
          created_at: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Update: {
          article_id?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "favorites_article_id_fkey"
            columns: ["article_id"]
            referencedRelation: "articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "favorites_user_id_fkey"
            columns: ["user_id"]
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      likes: {
        Row: {
          article_id: string
          created_at: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Update: {
          article_id?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "likes_article_id_fkey"
            columns: ["article_id"]
            referencedRelation: "articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_user_id_fkey"
            columns: ["user_id"]
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      operation_logs: {
        Row: {
          action: string
          actor_id: string | null
          actor_name: string
          created_at: string
          detail: string
          id: number
          target_id: string | null
          target_type: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_name?: string
          created_at?: string
          detail?: string
          id?: number
          target_id?: string | null
          target_type?: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_name?: string
          created_at?: string
          detail?: string
          id?: number
          target_id?: string | null
          target_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "operation_logs_actor_id_fkey"
            columns: ["actor_id"]
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          created_at: string
          detail: string
          handled_at: string | null
          handled_by: string | null
          id: string
          reason: string
          reporter_id: string
          reporter_name: string
          status: "pending" | "resolved" | "dismissed"
          target_id: string
          target_type: "article" | "comment"
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          detail?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          reason: string
          reporter_id?: string
          reporter_name?: string
          status?: "pending" | "resolved" | "dismissed"
          target_id: string
          target_type: "article" | "comment"
        }
        Update: {
          created_at?: string
          detail?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          reason?: string
          reporter_id?: string
          reporter_name?: string
          status?: "pending" | "resolved" | "dismissed"
          target_id?: string
          target_type?: "article" | "comment"
        }
        Relationships: [
          {
            foreignKeyName: "reports_handled_by_fkey"
            columns: ["handled_by"]
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_reporter_id_fkey"
            columns: ["reporter_id"]
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          actor_name: string
          article_id: string | null
          article_title: string
          comment_id: string | null
          content_preview: string
          created_at: string
          id: string
          kind: string
          read_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          actor_name?: string
          article_id?: string | null
          article_title?: string
          comment_id?: string | null
          content_preview?: string
          created_at?: string
          id?: string
          kind?: string
          read_at?: string | null
          user_id: string
        }
        Update: {
          actor_name?: string
          article_id?: string | null
          article_title?: string
          comment_id?: string | null
          content_preview?: string
          created_at?: string
          id?: string
          kind?: string
          read_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_article_id_fkey"
            columns: ["article_id"]
            referencedRelation: "articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_comment_id_fkey"
            columns: ["comment_id"]
            referencedRelation: "comments"
            referencedColumns: ["id"]
          }
        ]
      }
      profiles: {
        Row: {
          ai_review_enabled: boolean
          avatar_url: string | null
          bio: string
          created_at: string
          disabled: boolean
          email: string | null
          id: string
          phone: string | null
          role: Database["public"]["Enums"]["user_role"]
          updated_at: string
          username: string
        }
        ComputedFields: never
        Insert: {
          ai_review_enabled?: boolean
          avatar_url?: string | null
          bio?: string
          created_at?: string
          disabled?: boolean
          email?: string | null
          id: string
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
          username: string
        }
        Update: {
          ai_review_enabled?: boolean
          avatar_url?: string | null
          bio?: string
          created_at?: string
          disabled?: boolean
          email?: string | null
          id?: string
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
          username?: string
        }
        Relationships: []
      }
      tags: {
        Row: {
          created_at: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
    }
    Views: {
      category_stats: {
        Row: {
          article_count: number | null
          id: string | null
          name: string | null
          sort_order: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      tag_stats: {
        Row: {
          article_count: number | null
          id: string | null
          name: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      post_ai_comment: {
        Args: { p_article_id: string; p_content: string }
        Returns: string
      }
      delete_ai_comment: {
        Args: { p_article_id: string }
        Returns: number
      }
      consume_ai_quota: {
        Args: { p_limit?: number }
        Returns: Json
      }
      replace_article_tags: {
        Args: { p_article_id: string; p_tag_ids: string[] }
        Returns: undefined
      }
      mark_notifications_read: {
        Args: { p_ids?: string[] | null }
        Returns: number
      }
      notification_unread_count: {
        Args: Record<string, never>
        Returns: number
      }
      admin_set_article_removed: {
        Args: { p_article_id: string; p_removed: boolean }
        Returns: undefined
      }
      admin_set_user_disabled: {
        Args: { p_disabled: boolean; p_user_id: string }
        Returns: undefined
      }
      admin_set_user_role: {
        Args: {
          p_role: Database["public"]["Enums"]["user_role"]
          p_user_id: string
        }
        Returns: undefined
      }
      consume_device_quota: {
        Args: {
          p_device_id: string
          p_kind: string
          p_limit: number
          p_window_seconds: number
        }
        Returns: boolean
      }
      create_tag: { Args: { p_name: string }; Returns: string }
      get_user_role: {
        Args: { uid: string }
        Returns: Database["public"]["Enums"]["user_role"]
      }
      increment_article_views: {
        Args: { p_article_id: string }
        Returns: undefined
      }
      admin_handle_report: {
        Args: { p_action: string; p_report_id: string }
        Returns: undefined
      }
      admin_set_comment_hidden: {
        Args: { p_comment_id: string; p_hidden: boolean }
        Returns: undefined
      }
      list_public_authors: {
        Args: { p_limit?: number }
        Returns: {
          id: string
          username: string
          article_count: number
        }[]
      }
      platform_overview: { Args: Record<PropertyKey, never>; Returns: Json }
      public_profile: { Args: { p_user_id: string }; Returns: Json }
      request_device_id: { Args: Record<PropertyKey, never>; Returns: string }
      restore_article_revision: { Args: { p_revision_id: string }; Returns: undefined }
      submit_report: {
        Args: {
          p_target_type: string
          p_target_id: string
          p_reason: string
          p_detail?: string
        }
        Returns: string
      }
      track_article_view: { Args: { p_article_id: string }; Returns: undefined }
      username_taken: { Args: { p_username: string }; Returns: boolean }
    }
    Enums: {
      report_status: "pending" | "resolved" | "dismissed"
      report_target: "article" | "comment"
      user_role: "user" | "admin"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      report_status: ["pending", "resolved", "dismissed"],
      report_target: ["article", "comment"],
      user_role: ["user", "admin"],
    },
  },
} as const
