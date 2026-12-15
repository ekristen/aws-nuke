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
	testERIDNamespaceARN1 = "arn:aws:entityresolution:us-east-2:012345678901:idnamespace/namespace-1"
	testERIDNamespaceARN2 = "arn:aws:entityresolution:us-east-2:012345678901:idnamespace/namespace-2"
)

func Test_Mock_EntityResolutionIDNamespace_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListIdNamespaces(gomock.Any(), gomock.Eq(&entityresolution.ListIdNamespacesInput{
				MaxResults: ptr.Int32(25),
			}), gomock.Any()).
			Return(&entityresolution.ListIdNamespacesOutput{
				IdNamespaceSummaries: []entityresolutiontypes.IdNamespaceSummary{
					{
						IdNamespaceName: ptr.String("namespace-1"),
						IdNamespaceArn:  ptr.String(testERIDNamespaceARN1),
						Type:            entityresolutiontypes.IdNamespaceTypeSource,
						Description:     ptr.String("source namespace"),
						CreatedAt:       &created,
						UpdatedAt:       &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&entityresolution.ListTagsForResourceInput{
				ResourceArn: ptr.String(testERIDNamespaceARN1),
			})).
			Return(&entityresolution.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListIdNamespaces(gomock.Any(), gomock.Eq(&entityresolution.ListIdNamespacesInput{
				MaxResults: ptr.Int32(25),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&entityresolution.ListIdNamespacesOutput{
				IdNamespaceSummaries: []entityresolutiontypes.IdNamespaceSummary{
					{
						IdNamespaceName: ptr.String("namespace-2"),
						IdNamespaceArn:  ptr.String(testERIDNamespaceARN2),
						Type:            entityresolutiontypes.IdNamespaceTypeTarget,
						CreatedAt:       &created,
						UpdatedAt:       &updated,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&entityresolution.ListTagsForResourceInput{
				ResourceArn: ptr.String(testERIDNamespaceARN2),
			})).
			Return(&entityresolution.ListTagsForResourceOutput{
				Tags: map[string]string{},
			}, nil),
	)

	lister := &EntityResolutionIDNamespaceLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*EntityResolutionIDNamespace)
	a.Equal("namespace-1", *first.Name)
	a.Equal(testERIDNamespaceARN1, *first.ARN)
	a.Equal("SOURCE", first.Type)
	a.Equal("source namespace", *first.Description)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal("test", first.Tags["env"])

	second := resources[1].(*EntityResolutionIDNamespace)
	a.Equal("namespace-2", *second.Name)
	a.Equal("TARGET", second.Type)
	a.Nil(second.Description)
}

func Test_Mock_EntityResolutionIDNamespace_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	lister := &EntityResolutionIDNamespaceLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), entityResolutionUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_EntityResolutionIDNamespace_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		ListIdNamespaces(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&entityresolution.ListIdNamespacesOutput{
			IdNamespaceSummaries: []entityresolutiontypes.IdNamespaceSummary{
				{
					IdNamespaceName: ptr.String("namespace-1"),
					IdNamespaceArn:  ptr.String(testERIDNamespaceARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.AccessDeniedException{Message: ptr.String("denied")})

	lister := &EntityResolutionIDNamespaceLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	namespace := resources[0].(*EntityResolutionIDNamespace)
	a.Equal("namespace-1", *namespace.Name)
	a.Nil(namespace.Tags)
}

func Test_Mock_EntityResolutionIDNamespace_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		ListIdNamespaces(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.AccessDeniedException{Message: ptr.String("denied")})

	lister := &EntityResolutionIDNamespaceLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.NotNil(err)
	a.Nil(resources)
}

func Test_Mock_EntityResolutionIDNamespace_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	namespace := &EntityResolutionIDNamespace{
		Name:        ptr.String("namespace-1"),
		ARN:         ptr.String(testERIDNamespaceARN1),
		Type:        string(entityresolutiontypes.IdNamespaceTypeTarget),
		Description: ptr.String("target namespace"),
		CreatedAt:   &created,
		UpdatedAt:   &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := namespace.Properties()

	a.Equal("namespace-1", props.Get("Name"))
	a.Equal(testERIDNamespaceARN1, props.Get("ARN"))
	a.Equal("TARGET", props.Get("Type"))
	a.Equal("target namespace", props.Get("Description"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("namespace-1", namespace.String())
}

func Test_Mock_EntityResolutionIDNamespace_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		DeleteIdNamespace(gomock.Any(), gomock.Eq(&entityresolution.DeleteIdNamespaceInput{
			IdNamespaceName: ptr.String("namespace-1"),
		})).
		Return(&entityresolution.DeleteIdNamespaceOutput{}, nil)

	namespace := &EntityResolutionIDNamespace{
		svc:  mockSvc,
		Name: ptr.String("namespace-1"),
	}

	a.Nil(namespace.Remove(context.TODO()))
}

func Test_Mock_EntityResolutionIDNamespace_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		DeleteIdNamespace(gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.ResourceNotFoundException{Message: ptr.String("not found")})

	namespace := &EntityResolutionIDNamespace{
		svc:  mockSvc,
		Name: ptr.String("namespace-1"),
	}

	a.Nil(namespace.Remove(context.TODO()))
}

func Test_Mock_EntityResolutionIDNamespace_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	// Any error other than ResourceNotFoundException is returned as is, never as a hold.
	apiErr := &entityresolutiontypes.ThrottlingException{Message: ptr.String("rate exceeded")}
	mockSvc.EXPECT().
		DeleteIdNamespace(gomock.Any(), gomock.Any()).
		Return(nil, apiErr)

	namespace := &EntityResolutionIDNamespace{
		svc:  mockSvc,
		Name: ptr.String("namespace-1"),
	}

	err := namespace.Remove(context.TODO())
	a.ErrorIs(err, apiErr)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}
