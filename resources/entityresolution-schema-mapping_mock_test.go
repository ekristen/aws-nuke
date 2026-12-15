package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/entityresolution"
	entityresolutiontypes "github.com/aws/aws-sdk-go-v2/service/entityresolution/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_entityresolution"
)

const (
	testERSchemaMappingARN1 = "arn:aws:entityresolution:us-east-2:012345678901:schemamapping/schema-1"
	testERSchemaMappingARN2 = "arn:aws:entityresolution:us-east-2:012345678901:schemamapping/schema-2"
)

func Test_Mock_EntityResolutionSchemaMapping_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListSchemaMappings(gomock.Any(), gomock.Eq(&entityresolution.ListSchemaMappingsInput{
				MaxResults: ptr.Int32(25),
			}), gomock.Any()).
			Return(&entityresolution.ListSchemaMappingsOutput{
				SchemaList: []entityresolutiontypes.SchemaMappingSummary{
					{
						SchemaName:   ptr.String("schema-1"),
						SchemaArn:    ptr.String(testERSchemaMappingARN1),
						HasWorkflows: ptr.Bool(true),
						CreatedAt:    &created,
						UpdatedAt:    &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&entityresolution.ListTagsForResourceInput{
				ResourceArn: ptr.String(testERSchemaMappingARN1),
			})).
			Return(&entityresolution.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListSchemaMappings(gomock.Any(), gomock.Eq(&entityresolution.ListSchemaMappingsInput{
				MaxResults: ptr.Int32(25),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&entityresolution.ListSchemaMappingsOutput{
				SchemaList: []entityresolutiontypes.SchemaMappingSummary{
					{
						SchemaName:   ptr.String("schema-2"),
						SchemaArn:    ptr.String(testERSchemaMappingARN2),
						HasWorkflows: ptr.Bool(false),
						CreatedAt:    &created,
						UpdatedAt:    &updated,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&entityresolution.ListTagsForResourceInput{
				ResourceArn: ptr.String(testERSchemaMappingARN2),
			})).
			Return(&entityresolution.ListTagsForResourceOutput{
				Tags: map[string]string{},
			}, nil),
	)

	lister := &EntityResolutionSchemaMappingLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*EntityResolutionSchemaMapping)
	a.Equal("schema-1", *first.Name)
	a.Equal(testERSchemaMappingARN1, *first.ARN)
	a.True(*first.HasWorkflows)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal("test", first.Tags["env"])

	second := resources[1].(*EntityResolutionSchemaMapping)
	a.Equal("schema-2", *second.Name)
	a.False(*second.HasWorkflows)
}

func Test_Mock_EntityResolutionSchemaMapping_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	lister := &EntityResolutionSchemaMappingLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), entityResolutionUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_EntityResolutionSchemaMapping_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		ListSchemaMappings(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&entityresolution.ListSchemaMappingsOutput{
			SchemaList: []entityresolutiontypes.SchemaMappingSummary{
				{
					SchemaName: ptr.String("schema-1"),
					SchemaArn:  ptr.String(testERSchemaMappingARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.AccessDeniedException{Message: ptr.String("denied")})

	lister := &EntityResolutionSchemaMappingLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	schema := resources[0].(*EntityResolutionSchemaMapping)
	a.Equal("schema-1", *schema.Name)
	a.Nil(schema.Tags)
}

func Test_Mock_EntityResolutionSchemaMapping_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		ListSchemaMappings(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.AccessDeniedException{Message: ptr.String("denied")})

	lister := &EntityResolutionSchemaMappingLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.NotNil(err)
	a.Nil(resources)
}

func Test_Mock_EntityResolutionSchemaMapping_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	schema := &EntityResolutionSchemaMapping{
		Name:         ptr.String("schema-1"),
		ARN:          ptr.String(testERSchemaMappingARN1),
		HasWorkflows: ptr.Bool(false),
		CreatedAt:    &created,
		UpdatedAt:    &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := schema.Properties()

	a.Equal("schema-1", props.Get("Name"))
	a.Equal(testERSchemaMappingARN1, props.Get("ARN"))
	a.Equal("false", props.Get("HasWorkflows"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("schema-1", schema.String())
}

func Test_Mock_EntityResolutionSchemaMapping_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		DeleteSchemaMapping(gomock.Any(), gomock.Eq(&entityresolution.DeleteSchemaMappingInput{
			SchemaName: ptr.String("schema-1"),
		})).
		Return(&entityresolution.DeleteSchemaMappingOutput{}, nil)

	schema := &EntityResolutionSchemaMapping{
		svc:  mockSvc,
		Name: ptr.String("schema-1"),
	}

	a.Nil(schema.Remove(context.TODO()))
}

func Test_Mock_EntityResolutionSchemaMapping_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		DeleteSchemaMapping(gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.ResourceNotFoundException{Message: ptr.String("not found")})

	schema := &EntityResolutionSchemaMapping{
		svc:  mockSvc,
		Name: ptr.String("schema-1"),
	}

	a.Nil(schema.Remove(context.TODO()))
}

func Test_Mock_EntityResolutionSchemaMapping_RemoveInUse(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	// A schema mapping still referenced by a workflow fails with a plain error, never a hold,
	// because the workflow may be one the user chose to keep.
	conflict := &entityresolutiontypes.ConflictException{Message: ptr.String("schema mapping is in use")}
	mockSvc.EXPECT().
		DeleteSchemaMapping(gomock.Any(), gomock.Any()).
		Return(nil, conflict)

	schema := &EntityResolutionSchemaMapping{
		svc:  mockSvc,
		Name: ptr.String("schema-1"),
	}

	err := schema.Remove(context.TODO())
	a.ErrorIs(err, conflict)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}
