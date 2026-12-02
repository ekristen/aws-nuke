package resources

import (
	"context"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"

	"github.com/aws/aws-sdk-go-v2/service/appintegrations"
	appintegrationstypes "github.com/aws/aws-sdk-go-v2/service/appintegrations/types"
)

type mockAppIntegrationsEventIntegrationClient struct {
	mock.Mock
}

func (m *mockAppIntegrationsEventIntegrationClient) ListEventIntegrations(ctx context.Context,
	params *appintegrations.ListEventIntegrationsInput,
	_ ...func(*appintegrations.Options)) (*appintegrations.ListEventIntegrationsOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*appintegrations.ListEventIntegrationsOutput), args.Error(1)
}

func (m *mockAppIntegrationsEventIntegrationClient) DeleteEventIntegration(ctx context.Context,
	params *appintegrations.DeleteEventIntegrationInput,
	_ ...func(*appintegrations.Options)) (*appintegrations.DeleteEventIntegrationOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*appintegrations.DeleteEventIntegrationOutput), args.Error(1)
}

func Test_Mock_AppIntegrationsEventIntegration_ListAndRemove(t *testing.T) {
	a := assert.New(t)
	svc := new(mockAppIntegrationsEventIntegrationClient)

	svc.On("ListEventIntegrations", mock.Anything, mock.Anything).Return(&appintegrations.ListEventIntegrationsOutput{
		EventIntegrations: []appintegrationstypes.EventIntegration{{
			Name:           ptr.String("Connect-Cases-Event-Integration"),
			EventBridgeBus: ptr.String("connect-cases-to-customer-profiles"),
			Tags:           map[string]string{"Environment": "test"},
		}},
	}, nil)
	svc.On("DeleteEventIntegration", mock.Anything,
		&appintegrations.DeleteEventIntegrationInput{Name: ptr.String("Connect-Cases-Event-Integration")}).
		Return(&appintegrations.DeleteEventIntegrationOutput{}, nil)

	lister := AppIntegrationsEventIntegrationLister{mockSvc: svc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	integration := resources[0].(*AppIntegrationsEventIntegration)
	a.Equal("Connect-Cases-Event-Integration", integration.String())
	a.Equal("connect-cases-to-customer-profiles", integration.Properties().Get("EventBridgeBus"))
	a.Equal("test", integration.Properties().Get("tag:Environment"))
	a.Nil(integration.Remove(context.TODO()))
	svc.AssertExpectations(t)
}
