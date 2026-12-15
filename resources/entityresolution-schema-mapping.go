package resources

import (
	"context"
	"errors"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/entityresolution"
	entityresolutiontypes "github.com/aws/aws-sdk-go-v2/service/entityresolution/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const EntityResolutionSchemaMappingResource = "EntityResolutionSchemaMapping"

func init() {
	registry.Register(&registry.Registration{
		Name:     EntityResolutionSchemaMappingResource,
		Scope:    nuke.Account,
		Resource: &EntityResolutionSchemaMapping{},
		Lister:   &EntityResolutionSchemaMappingLister{},
		// Matching workflows, ID mapping workflows and ID namespaces all reference schema mappings.
		DependsOn: []string{
			EntityResolutionMatchingWorkflowResource,
			EntityResolutionIDMappingWorkflowResource,
			EntityResolutionIDNamespaceResource,
		},
		AlternativeResource: "AWS::EntityResolution::SchemaMapping",
	})
}

type EntityResolutionSchemaMappingLister struct {
	EntityResolution
	svc EntityResolutionAPI
}

func (l *EntityResolutionSchemaMappingLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = entityresolution.NewFromConfig(*opts.Config)
	}

	paginator := entityresolution.NewListSchemaMappingsPaginator(svc, &entityresolution.ListSchemaMappingsInput{
		MaxResults: aws.Int32(entityResolutionMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.SchemaList {
			resources = append(resources, &EntityResolutionSchemaMapping{
				svc:          svc,
				Name:         item.SchemaName,
				ARN:          item.SchemaArn,
				HasWorkflows: item.HasWorkflows,
				CreatedAt:    item.CreatedAt,
				UpdatedAt:    item.UpdatedAt,
				Tags:         entityResolutionTags(ctx, svc, opts.Logger, item.SchemaArn),
			})
		}
	}

	return resources, nil
}

type EntityResolutionSchemaMapping struct {
	svc EntityResolutionAPI

	Name         *string           `description:"The name of the schema mapping"`
	ARN          *string           `description:"The ARN of the schema mapping"`
	HasWorkflows *bool             `description:"Whether the schema mapping has been applied to a workflow"`
	CreatedAt    *time.Time        `description:"The time that the schema mapping was created"`
	UpdatedAt    *time.Time        `description:"The time that the schema mapping was last updated"`
	Tags         map[string]string `description:"The tags associated with the schema mapping"`
}

// Remove deletes the schema mapping. It fails while a workflow still references it; that error is
// returned as is so it is retried, since the workflow may be one the user chose to keep.
func (r *EntityResolutionSchemaMapping) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteSchemaMapping(ctx, &entityresolution.DeleteSchemaMappingInput{
		SchemaName: r.Name,
	})

	var notFound *entityresolutiontypes.ResourceNotFoundException
	if errors.As(err, &notFound) {
		return nil
	}

	return err
}

func (r *EntityResolutionSchemaMapping) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *EntityResolutionSchemaMapping) String() string {
	return *r.Name
}
